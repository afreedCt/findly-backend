import CLAIM from "../Models/claimModel.js";
import POST from "../Models/postModel.js";
import CONVERSATION from "../Models/conversationModel.js";
import { transitionClaim } from "../services/claimTransitionService.js";

export const addClaimController = async (req, res, next) => {
  try {
    const {
      message,
      postId,
      verificationAnswers = "",
      evidence = [],
    } = req.body;
    if (
      !postId ||
      !message?.trim() ||
      message.length > 2000 ||
      typeof verificationAnswers !== "string" ||
      !verificationAnswers.trim() ||
      verificationAnswers.length > 3000 ||
      !Array.isArray(evidence) ||
      evidence.length > 5 ||
      evidence.some((item) => typeof item !== "string" || item.length > 2048)
    )
      return res
        .status(422)
        .json({
          success: false,
          message: "Add a claim message and ownership verification details",
        });
    const post = await POST.findOne({
      _id: postId,
      type: "found",
      status: "active",
    }).select("postedBy");
    if (!post)
      return res
        .status(404)
        .json({ success: false, message: "Post unavailable" });
    if (String(post.postedBy) === String(req.userId))
      return res
        .status(403)
        .json({ success: false, message: "You cannot claim your own post" });
    if (
      await CLAIM.exists({
        postId,
        claimerId: req.userId,
        status: {
          $in: ["pending", "approved", "handover_pending", "disputed"],
        },
      })
    )
      return res
        .status(409)
        .json({
          success: false,
          message: "You already have an active claim for this post",
        });
    const claim = await CLAIM.create({
      claimerId: req.userId,
      finderId: post.postedBy,
      postId,
      activePairKey: `${postId}:${req.userId}`,
      message: message.trim(),
      verificationAnswers: verificationAnswers.trim(),
      evidence,
      statusHistory: [
        { actorId: req.userId, to: "pending", reason: "Claim submitted" },
      ],
    });
    const notification = await MESSAGE.create({
      senderId: req.userId,
      receiverId: post.postedBy,
      title: "New claim received",
      text: `A community member submitted a claim for your found item: ${claim.message.slice(0, 180)}`,
      type: "claimUpdate",
      postId: post._id,
    });
    req.app
      .get("io")
      ?.to(`user:${post.postedBy}`)
      .emit("notification:new", {
        _id: notification._id,
        type: notification.type,
        title: notification.title,
        text: notification.text,
        postId: post._id,
        createdAt: notification.createdAt,
      });
    req.app
      .get("io")
      ?.to(`user:${post.postedBy}`)
      .emit("claim:updated", {
        claimId: claim._id,
        postId: post._id,
        status: "pending",
      });
    return res
      .status(201)
      .json({
        success: true,
        message: "Claim submitted",
        claim: {
          _id: claim._id,
          postId: claim.postId,
          claimerId: claim.claimerId,
          message: claim.message,
          status: claim.status,
          createdAt: claim.createdAt,
        },
      });
  } catch (error) {
    if (error.code === 11000)
      return res
        .status(409)
        .json({ success: false, message: "An active claim already exists" });
    next(error);
  }
};

export const getAllClaimsController = async (req, res, next) => {
  try {
    const ownedPostIds = await POST.find({ postedBy: req.userId }).distinct(
      "_id",
    );
    const claims = await CLAIM.find({
      $or: [{ claimerId: req.userId }, { postId: { $in: ownedPostIds } }],
    })
      .select(
        "postId claimerId finderId message status decisionReason decidedAt evidence statusHistory createdAt updatedAt +verificationAnswers",
      )
      .populate({
        path: "postId",
        select: "title type location status postImage postedBy",
      })
      .populate({ path: "claimerId", select: "username profilePic" })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    const conversations = await CONVERSATION.find({
      claimId: { $in: claims.map((claim) => claim._id) },
    })
      .select("_id claimId handoff readOnlyAt")
      .lean();
    const byClaim = new Map(
      conversations.map((item) => [String(item.claimId), item]),
    );
    return res.json({
      success: true,
      claims: claims.map((claim) => {
        const owner =
          String(claim.postId?.postedBy?._id || claim.postId?.postedBy) ===
          String(req.userId);
        if (!owner) {
          delete claim.verificationAnswers;
          delete claim.evidence;
        }
        const conversation = byClaim.get(String(claim._id));
        claim.conversationId = conversation?._id || null;
        claim.handoff = conversation?.handoff || null;
        claim.conversationReadOnlyAt = conversation?.readOnlyAt || null;
        return claim;
      }),
    });
  } catch (error) {
    next(error);
  }
};

export const updateClaimController = async (req, res, next) => {
  try {
    const action =
      req.body.action ||
      { approved: "approve", rejected: "reject", cancelled: "cancel" }[
        req.body.status
      ];
    const result = await transitionClaim({
      claimId: req.params.id,
      actorId: req.userId,
      actorRole: req.user?.role,
      action,
      reason: req.body.reason || "",
    });
    if (result.status !== 200)
      return res
        .status(result.status)
        .json({ success: false, message: result.message });
    const io = req.app.get("io");
    for (const notification of result.notifications || []) {
      io?.to(`user:${notification.receiverId}`).emit("notification:new", {
        _id: notification._id,
        type: notification.type,
        title: notification.title,
        text: notification.text,
        postId: notification.postId,
        conversationId: notification.conversationId,
        createdAt: notification.createdAt,
      });
    }
    io?.to(`user:${result.claim.claimerId}`).emit("claim:updated", {
      claimId: result.claim._id,
      postId: result.claim.postId,
      status: result.claim.status,
      conversationId: result.conversationId,
    });
    if (result.conversationId)
      io?.to(`conversation:${result.conversationId}`).emit("claim:updated", {
        claimId: result.claim._id,
        postId: result.claim.postId,
        status: result.claim.status,
        conversationId: result.conversationId,
      });
    if (result.previousClaimId) {
      const previous = await CLAIM.findById(result.previousClaimId)
        .select("claimerId postId")
        .lean();
      if (previous) {
        const oldConversation = await CONVERSATION.findOne({
          claimId: previous._id,
        })
          .select("_id")
          .lean();
        const payload = {
          claimId: previous._id,
          postId: previous.postId,
          status: "revoked",
          conversationId: oldConversation?._id || null,
        };
        io?.to(`user:${previous.claimerId}`).emit("claim:updated", payload);
        if (oldConversation)
          io?.to(`conversation:${oldConversation._id}`).emit(
            "claim:updated",
            payload,
          );
      }
    }
    return res.json({
      success: true,
      updatedClaim: result.claim,
      conversationId: result.conversationId || null,
      previousClaimId: result.previousClaimId || null,
    });
  } catch (error) {
    next(error);
  }
};
