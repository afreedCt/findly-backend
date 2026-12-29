import CONVERSATION from "../Models/conversationModel.js";
import CLAIM from "../Models/claimModel.js";
import POST from "../Models/postModel.js";
import MESSAGE from "../Models/messageModel.js";
import { recordClaimTransition } from "../services/claimTransitionService.js";
import { handoffActionAllowed } from "../services/claimPolicy.js";
import { isConversationParticipant } from "../services/conversationAccess.js";
import { persistConversationMessage } from "../services/conversationMessageService.js";

export const listConversations = async (req, res, next) => {
  try {
    const ownedPosts = await POST.find({ postedBy: req.userId }).distinct(
      "_id",
    );
    const approvedClaims = await CLAIM.find({
      status: "approved",
      $or: [{ claimerId: req.userId }, { postId: { $in: ownedPosts } }],
    })
      .select("_id postId claimerId")
      .populate({ path: "postId", select: "postedBy" })
      .limit(200)
      .lean();
    for (const claim of approvedClaims) {
      if (!claim.postId) continue;
      await CONVERSATION.updateOne(
        { claimId: claim._id },
        {
          $setOnInsert: {
            claimId: claim._id,
            postId: claim.postId._id,
            finderId: claim.postId.postedBy,
            claimantId: claim.claimerId,
          },
        },
        { upsert: true },
      );
    }
    const rows = await CONVERSATION.find({
      $or: [{ finderId: req.userId }, { claimantId: req.userId }],
    })
      .populate({ path: "postId", select: "title postImage status" })
      .populate({ path: "finderId", select: "username profilePic" })
      .populate({ path: "claimantId", select: "username profilePic" })
      .select("claimId postId finderId claimantId handoff updatedAt messages")
      .sort({ updatedAt: -1 })
      .limit(100)
      .lean();
    res.json({
      success: true,
      conversations: rows.map(({ messages, ...row }) => ({
        ...row,
        unreadCount: messages.filter(
          (m) =>
            String(m.senderId) !== String(req.userId) &&
            !m.readBy.some((id) => String(id) === String(req.userId)),
        ).length,
      })),
    });
  } catch (error) {
    next(error);
  }
};

export const getConversation = async (req, res, next) => {
  try {
    const conversation = await CONVERSATION.findById(req.params.id)
      .populate({ path: "postId", select: "title postImage status" })
      .populate({ path: "finderId", select: "username profilePic" })
      .populate({ path: "claimantId", select: "username profilePic" })
      .select("-__v")
      .lean();
    if (!conversation || !isConversationParticipant(conversation, req.userId))
      return res
        .status(404)
        .json({ success: false, message: "Conversation not found" });
    const page = Math.max(1, Number(req.query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 30));
    const messages = conversation.messages
      .slice()
      .sort((a, b) => a.createdAt - b.createdAt);
    const selected = messages.slice(
      Math.max(0, messages.length - page * limit),
      messages.length - (page - 1) * limit || undefined,
    );
    const claim = await CLAIM.findById(conversation.claimId)
      .select("status")
      .lean();
    try {
      await CONVERSATION.updateOne(
        { _id: conversation._id },
        { $addToSet: { "messages.$[message].readBy": req.userId } },
        { arrayFilters: [{ "message.senderId": { $ne: req.userId } }] },
      );
      const messageIds = selected
        .filter((message) => String(message.senderId) !== String(req.userId))
        .map((message) => message._id);
      if (messageIds.length)
        req.app
          .get("io")
          ?.to(`conversation:${conversation._id}`)
          .emit("messages:read", {
            conversationId: conversation._id,
            readerId: req.userId,
            messageIds,
          });
      await MESSAGE.updateMany(
        {
          receiverId: req.userId,
          conversationId: conversation._id,
          type: "chat",
          status: "unread",
        },
        { $set: { status: "read" } },
      );
      req.app.get("io")?.to(`user:${req.userId}`).emit("notifications:refresh");
    } catch (error) {
      console.error("Conversation read-state update failed:", error.message);
    }
    res.json({
      success: true,
      conversation: {
        _id: conversation._id,
        claimId: conversation.claimId,
        postId: conversation.postId,
        finderId: conversation.finderId,
        claimantId: conversation.claimantId,
        claimStatus: claim?.status || "closed",
        handoff: conversation.handoff,
        messages: selected,
      },
    });
  } catch (error) {
    next(error);
  }
};

export const sendConversationMessage = async (req, res, next) => {
  try {
    const result = await persistConversationMessage({
      conversationId: req.params.id,
      userId: req.userId,
      text: req.body.text,
      clientMessageId: req.body.clientMessageId,
      io: req.app.get("io"),
    });
    res
      .status(result.duplicate ? 200 : 201)
      .json({
        success: true,
        message: result.message,
        duplicate: result.duplicate,
      });
  } catch (error) {
    if (error.status)
      return res
        .status(error.status)
        .json({ success: false, message: error.message });
    next(error);
  }
};

export const updateHandoff = async (req, res, next) => {
  try {
    const { action, meetingNotes = "" } = req.body;
    if (
      ![
        "propose",
        "accept",
        "confirm_given",
        "confirm_received",
        "cancel",
        "dispute",
      ].includes(action)
    )
      return res
        .status(422)
        .json({ success: false, message: "Choose a valid handoff action" });
    if (typeof meetingNotes !== "string" || meetingNotes.length > 1000)
      return res
        .status(422)
        .json({ success: false, message: "Meeting notes are too long" });
    const conversation = await CONVERSATION.findById(req.params.id);
    if (!conversation || !isConversationParticipant(conversation, req.userId))
      return res
        .status(404)
        .json({ success: false, message: "Conversation not found" });
    if (conversation.readOnlyAt)
      return res
        .status(409)
        .json({ success: false, message: "This conversation is read-only" });
    const claim = await CLAIM.findById(conversation.claimId).select(
      "status postId",
    );
    if (!claim || !["approved", "handover_pending"].includes(claim.status))
      return res
        .status(409)
        .json({ success: false, message: "Handoff is unavailable" });
    const isFinder = String(conversation.finderId) === String(req.userId);
    const h = conversation.handoff || {};
    const currentState = h.status || "not_started";
    let nextState = currentState;
    if (
      !handoffActionAllowed({ action, isFinder, status: nextState, handoff: h })
    ) {
      const finderOnly = ["propose", "confirm_given", "cancel"].includes(
        action,
      );
      const claimantOnly = ["accept", "confirm_received"].includes(action);
      return res
        .status(
          (finderOnly && !isFinder) || (claimantOnly && isFinder) ? 403 : 409,
        )
        .json({
          success: false,
          message:
            "This handoff action is unavailable for your role or the current status",
        });
    }
    let notificationTitle = "Handoff updated";
    let notificationText = "The handoff status changed.";
    if (action === "propose") {
      if (!isFinder)
        return res
          .status(403)
          .json({
            success: false,
            message: "Only the finder can propose a handoff",
          });
      if (!["not_started", "cancelled"].includes(nextState))
        return res
          .status(409)
          .json({
            success: false,
            message: "A handoff is already in progress",
          });
      nextState = "proposed";
      notificationTitle = "Handoff proposed";
      notificationText =
        "The finder proposed an item return. Review the plan in your conversation.";
      const changed = await CONVERSATION.updateOne(
        {
          _id: conversation._id,
          readOnlyAt: { $exists: false },
          "handoff.status": h.status || "not_started",
        },
        {
          $set: {
            "handoff.status": nextState,
            "handoff.proposedBy": req.userId,
            "handoff.proposedAt": new Date(),
            "handoff.meetingNotes": meetingNotes.trim(),
          },
        },
      );
      if (!changed.modifiedCount)
        return res
          .status(409)
          .json({
            success: false,
            message: "Handoff changed; refresh and retry",
          });
      const transitioned = await recordClaimTransition({
        claimId: claim._id,
        actorId: req.userId,
        from: claim.status,
        to: "handover_pending",
        reason: "Finder proposed handoff",
      });
      if (!transitioned) {
        await CONVERSATION.updateOne(
          { _id: conversation._id, "handoff.status": "proposed" },
          { $set: { "handoff.status": h.status || "not_started" } },
        );
        return res
          .status(409)
          .json({
            success: false,
            message: "Claim changed; refresh and retry",
          });
      }
    } else if (action === "accept") {
      if (isFinder)
        return res
          .status(403)
          .json({
            success: false,
            message: "Only the claimant can accept the proposal",
          });
      if (nextState !== "proposed")
        return res
          .status(409)
          .json({
            success: false,
            message: "There is no handoff proposal to accept",
          });
      nextState = "agreed";
      notificationTitle = "Handoff accepted";
      notificationText = "The claimant accepted the handoff proposal.";
      const changed = await CONVERSATION.updateOne(
        {
          _id: conversation._id,
          readOnlyAt: { $exists: false },
          "handoff.status": "proposed",
        },
        {
          $set: {
            "handoff.status": nextState,
            "handoff.acceptedAt": new Date(),
          },
        },
      );
      if (!changed.modifiedCount)
        return res
          .status(409)
          .json({
            success: false,
            message: "Handoff changed; refresh and retry",
          });
    } else if (action === "confirm_given") {
      if (!isFinder)
        return res
          .status(403)
          .json({
            success: false,
            message: "Only the finder can confirm giving the item",
          });
      if (nextState !== "agreed" || h.finderGivenAt)
        return res
          .status(409)
          .json({
            success: false,
            message: "The handoff is not ready for finder confirmation",
          });
      nextState = "awaiting_confirmation";
      notificationTitle = "Finder confirmed handoff";
      notificationText =
        "The finder confirmed giving the item. Confirm receipt only after you have it.";
      const changed = await CONVERSATION.updateOne(
        {
          _id: conversation._id,
          readOnlyAt: { $exists: false },
          "handoff.status": "agreed",
          "handoff.finderGivenAt": { $exists: false },
        },
        {
          $set: {
            "handoff.status": nextState,
            "handoff.finderGivenAt": new Date(),
          },
        },
      );
      if (!changed.modifiedCount)
        return res
          .status(409)
          .json({
            success: false,
            message: "Handoff changed; refresh and retry",
          });
    } else if (action === "confirm_received") {
      if (isFinder)
        return res
          .status(403)
          .json({
            success: false,
            message: "Only the claimant can confirm receipt",
          });
      if (
        nextState !== "awaiting_confirmation" ||
        !h.finderGivenAt ||
        h.claimantReceivedAt
      )
        return res
          .status(409)
          .json({
            success: false,
            message: "The finder must confirm giving the item first",
          });
      const marked = await CONVERSATION.updateOne(
        {
          _id: conversation._id,
          readOnlyAt: { $exists: false },
          "handoff.status": "awaiting_confirmation",
          "handoff.finderGivenAt": { $exists: true },
          "handoff.claimantReceivedAt": { $exists: false },
        },
        {
          $set: {
            "handoff.status": "completed",
            "handoff.claimantReceivedAt": new Date(),
          },
        },
      );
      if (!marked.modifiedCount)
        return res
          .status(409)
          .json({
            success: false,
            message: "Handoff changed; refresh and retry",
          });
      const post = await POST.findOneAndUpdate(
        { _id: claim.postId, status: "claimed", activeClaimId: claim._id },
        { $set: { status: "returned" }, $unset: { activeClaimId: 1 } },
        { new: true },
      );
      if (!post) {
        await CONVERSATION.updateOne(
          { _id: conversation._id, "handoff.status": "completed" },
          {
            $set: { "handoff.status": "awaiting_confirmation" },
            $unset: { "handoff.claimantReceivedAt": 1 },
          },
        );
        return res.status(409).json({
          success: false,
          message: "Post status changed before handoff completion",
        });
      }
      const completedClaim = await recordClaimTransition({
        claimId: claim._id,
        actorId: req.userId,
        from: claim.status,
        to: "returned",
        reason: "Both parties confirmed handoff",
      });
      if (!completedClaim) {
        await POST.updateOne(
          {
            _id: post._id,
            status: "returned",
            activeClaimId: { $exists: false },
          },
          { $set: { status: "claimed", activeClaimId: claim._id } },
        );
        await CONVERSATION.updateOne(
          { _id: conversation._id, "handoff.status": "completed" },
          {
            $set: { "handoff.status": "awaiting_confirmation" },
            $unset: { "handoff.claimantReceivedAt": 1 },
          },
        );
        return res
          .status(409)
          .json({
            success: false,
            message: "Claim state changed before the return was recorded",
          });
      }
      nextState = "completed";
      notificationTitle = "Item return confirmed";
      notificationText = "Both parties confirmed the item return.";
    } else if (action === "cancel") {
      if (!isFinder)
        return res
          .status(403)
          .json({
            success: false,
            message: "Only the finder can cancel a handoff",
          });
      if (
        !["proposed", "agreed"].includes(nextState) ||
        h.finderGivenAt ||
        h.claimantReceivedAt
      )
        return res
          .status(409)
          .json({
            success: false,
            message: "This handoff cannot be cancelled",
          });
      nextState = "cancelled";
      notificationTitle = "Handoff cancelled";
      notificationText = "The finder cancelled the handoff proposal.";
      const changed = await CONVERSATION.updateOne(
        {
          _id: conversation._id,
          readOnlyAt: { $exists: false },
          "handoff.status": currentState,
          "handoff.finderGivenAt": { $exists: false },
        },
        {
          $set: {
            "handoff.status": nextState,
            "handoff.cancelledAt": new Date(),
          },
        },
      );
      if (!changed.modifiedCount)
        return res
          .status(409)
          .json({
            success: false,
            message: "Handoff changed; refresh and retry",
          });
      const transitioned = await recordClaimTransition({
        claimId: claim._id,
        actorId: req.userId,
        from: claim.status,
        to: "approved",
        reason: "Handoff cancelled before physical return",
      });
      if (!transitioned) {
        const rollback = { $set: { "handoff.status": currentState } };
        if (h.cancelledAt) rollback.$set["handoff.cancelledAt"] = h.cancelledAt;
        else rollback.$unset = { "handoff.cancelledAt": 1 };
        await CONVERSATION.updateOne(
          { _id: conversation._id, "handoff.status": "cancelled" },
          rollback,
        );
        return res
          .status(409)
          .json({
            success: false,
            message: "Claim changed; administrator review may be needed",
          });
      }
    } else {
      if (!["proposed", "agreed", "awaiting_confirmation"].includes(nextState))
        return res
          .status(409)
          .json({
            success: false,
            message: "There is no active handoff to dispute",
          });
      nextState = "disputed";
      notificationTitle = "Handoff problem reported";
      notificationText =
        "A participant reported a handoff problem. Admin review may be required.";
      const changed = await CONVERSATION.updateOne(
        {
          _id: conversation._id,
          readOnlyAt: { $exists: false },
          "handoff.status": currentState,
        },
        { $set: { "handoff.status": nextState } },
      );
      if (!changed.modifiedCount)
        return res
          .status(409)
          .json({
            success: false,
            message: "Handoff changed; refresh and retry",
          });
      const transitioned = await recordClaimTransition({
        claimId: claim._id,
        actorId: req.userId,
        from: claim.status,
        to: "disputed",
        reason: "Participant reported a handoff problem",
      });
      if (!transitioned) {
        await CONVERSATION.updateOne(
          { _id: conversation._id, "handoff.status": "disputed" },
          { $set: { "handoff.status": currentState } },
        );
        return res
          .status(409)
          .json({
            success: false,
            message: "Claim changed; refresh and retry",
          });
      }
    }
    const receiverId = isFinder
      ? conversation.claimantId
      : conversation.finderId;
    const notification = await MESSAGE.create({
      senderId: req.userId,
      receiverId,
      title: notificationTitle,
      text: notificationText,
      type: "claimUpdate",
      postId: claim.postId,
      conversationId: conversation._id,
    });
    const current = await CONVERSATION.findById(conversation._id)
      .select("handoff")
      .lean();
    const claimStatus =
      nextState === "completed"
        ? "returned"
        : (await CLAIM.findById(claim._id).select("status").lean())?.status;
    const io = req.app.get("io");
    io?.to(`conversation:${conversation._id}`).emit("handoff:updated", {
      conversationId: conversation._id,
      handoff: current.handoff,
      claimStatus,
    });
    io?.to(`user:${receiverId}`).emit("notification:new", {
      _id: notification._id,
      type: notification.type,
      title: notification.title,
      text: notification.text,
      conversationId: conversation._id,
      postId: claim.postId,
      createdAt: notification.createdAt,
    });
    res.json({
      success: true,
      handoff: current.handoff,
      returned: nextState === "completed",
      claimStatus,
    });
  } catch (error) {
    next(error);
  }
};
