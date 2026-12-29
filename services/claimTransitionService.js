import CLAIM from "../Models/claimModel.js";
import POST from "../Models/postModel.js";
import CONVERSATION from "../Models/conversationModel.js";
import MESSAGE from "../Models/messageModel.js";
import { claimSwitchPolicy } from "./claimPolicy.js";

const decisionStatuses = [
  "pending",
  "approved",
  "rejected",
  "cancelled",
  "revoked",
  "handover_pending",
  "returned",
  "disputed",
  "closed",
];
const historyEntry = (actorId, from, to, reason) => ({
  actorId,
  from,
  to,
  reason: reason || "",
  at: new Date(),
});

export async function transitionClaim({
  claimId,
  actorId,
  actorRole,
  action,
  reason = "",
}) {
  const claim = await CLAIM.findById(claimId).select("+verificationAnswers");
  if (!claim) return { status: 404, message: "Claim not found" };
  const post = await POST.findById(claim.postId).select(
    "postedBy status activeClaimId",
  );
  if (!post) return { status: 404, message: "Post not found" };
  const isFinder = String(post.postedBy) === String(actorId);
  if (
    !isFinder &&
    actorRole !== "admin" &&
    !(action === "cancel" && String(claim.claimerId) === String(actorId))
  )
    return { status: 403, message: "Forbidden" };
  if (String(claim.claimerId) === String(actorId) && action !== "cancel")
    return { status: 403, message: "A claimant cannot decide their own claim" };
  if (["reject", "switch"].includes(action) && !String(reason).trim())
    return { status: 422, message: "A reason is required for this decision" };
  if (action === "cancel") {
    if (
      String(claim.claimerId) !== String(actorId) ||
      claim.status !== "pending"
    )
      return {
        status: 409,
        message: "Only your pending claim can be cancelled",
      };
    const changed = await CLAIM.findOneAndUpdate(
      { _id: claim._id, status: "pending" },
      {
        $set: { status: "cancelled", decisionReason: reason.trim() },
        $unset: { activePairKey: 1 },
        $push: {
          statusHistory: historyEntry(actorId, "pending", "cancelled", reason),
        },
      },
      { new: true },
    );
    if (!changed)
      return { status: 409, message: "Claim changed; refresh and retry" };
    const notification = await MESSAGE.create({
      senderId: actorId,
      receiverId: post.postedBy,
      title: "Claim cancelled",
      text: "A claimant withdrew their request for your found item.",
      type: "claimUpdate",
      postId: post._id,
    });
    return { status: 200, claim: changed, notifications: [notification] };
  }
  if (action === "reject") {
    if (claim.status !== "pending")
      return { status: 409, message: "Only pending claims can be rejected" };
    const changed = await CLAIM.findOneAndUpdate(
      { _id: claim._id, status: "pending" },
      {
        $set: {
          status: "rejected",
          decisionReason: reason.trim(),
          decidedAt: new Date(),
        },
        $unset: { activePairKey: 1 },
        $push: {
          statusHistory: historyEntry(actorId, "pending", "rejected", reason),
        },
      },
      { new: true },
    );
    if (!changed)
      return { status: 409, message: "Claim changed; refresh and retry" };
    const notification = await MESSAGE.create({
      senderId: actorId,
      receiverId: claim.claimerId,
      title: "Claim not approved",
      text: reason.trim(),
      type: "claimUpdate",
      postId: post._id,
    });
    return { status: 200, claim: changed, notifications: [notification] };
  }
  if (!["approve", "switch"].includes(action))
    return { status: 422, message: "Unsupported claim action" };
  if (claim.status !== "pending")
    return { status: 409, message: "Only a pending claim can be approved" };

  let currentId = post.activeClaimId;
  if (!currentId && post.status === "claimed") {
    const legacyApproved = await CLAIM.findOne({
      postId: post._id,
      status: { $in: ["approved", "handover_pending"] },
    })
      .select("_id")
      .lean();
    if (legacyApproved) {
      currentId = legacyApproved._id;
      await POST.updateOne(
        { _id: post._id, status: "claimed", activeClaimId: null },
        { $set: { activeClaimId: currentId } },
      );
    }
  }
  if (currentId) {
    if (action !== "switch")
      return {
        status: 409,
        message:
          "Another claim is already approved. Use Change approved claim.",
      };
    const previous = await CLAIM.findById(currentId).select(
      "claimerId status decisionReason decidedAt",
    );
    if (
      !previous ||
      !["approved", "handover_pending", "disputed"].includes(previous.status)
    )
      return {
        status: 409,
        message: "The current approved claim needs administrator review",
      };
    const oldConversation = await CONVERSATION.findOne({ claimId: currentId });
    const handoff = oldConversation?.handoff || {};
    const switchPolicy = claimSwitchPolicy(handoff);
    if (!switchPolicy.allowed)
      return {
        status: 409,
        message: `${switchPolicy.reason}. Administrator review is required before switching.`,
      };
    const switchAt = new Date();
    if (oldConversation) {
      const frozen = await CONVERSATION.updateOne(
        {
          _id: oldConversation._id,
          readOnlyAt: { $exists: false },
          "handoff.finderGivenAt": { $exists: false },
          "handoff.claimantReceivedAt": { $exists: false },
        },
        { $set: { readOnlyAt: switchAt, readOnlyReason: reason.trim() } },
      );
      if (!frozen.modifiedCount)
        return {
          status: 409,
          message:
            "The conversation or handoff changed. Refresh; administrator review may be required.",
        };
    }
    const pointer = await POST.findOneAndUpdate(
      { _id: post._id, status: "claimed", activeClaimId: currentId },
      { $set: { activeClaimId: claim._id } },
      { new: true },
    );
    if (!pointer) {
      if (oldConversation)
        await CONVERSATION.updateOne(
          { _id: oldConversation._id, readOnlyAt: switchAt },
          { $unset: { readOnlyAt: 1, readOnlyReason: 1 } },
        );
      return {
        status: 409,
        message: "The active claim changed. Refresh and retry.",
      };
    }
    try {
      const revoked = await CLAIM.findOneAndUpdate(
        { _id: currentId, status: previous.status },
        {
          $set: {
            status: "revoked",
            decisionReason: reason.trim(),
            decidedAt: new Date(),
          },
          $unset: { activePairKey: 1 },
          $push: {
            statusHistory: historyEntry(
              actorId,
              previous.status,
              "revoked",
              reason,
            ),
          },
        },
        { new: true },
      );
      if (!revoked)
        throw new Error("Previous approval changed while switching");
      const approved = await CLAIM.findOneAndUpdate(
        { _id: claim._id, status: "pending" },
        {
          $set: {
            status: "approved",
            finderId: post.postedBy,
            decisionReason: reason.trim(),
            decidedAt: new Date(),
          },
          $push: {
            statusHistory: historyEntry(actorId, "pending", "approved", reason),
          },
        },
        { new: true },
      );
      if (!approved) throw new Error("New claim changed while switching");
      if (oldConversation)
        await CONVERSATION.updateOne(
          { _id: oldConversation._id, readOnlyAt: switchAt },
          {
            $set: {
              "handoff.status": switchPolicy.cancelHandoff
                ? "cancelled"
                : handoff.status,
              ...(switchPolicy.cancelHandoff
                ? { "handoff.cancelledAt": switchAt }
                : {}),
            },
          },
        );
      await CONVERSATION.findOneAndUpdate(
        { claimId: approved._id },
        {
          $setOnInsert: {
            claimId: approved._id,
            postId: post._id,
            finderId: post.postedBy,
            claimantId: approved.claimerId,
          },
        },
        { upsert: true, new: true },
      );
      const notifications = await MESSAGE.create([
        {
          senderId: actorId,
          receiverId: previous.claimerId,
          title: "Claim approval withdrawn",
          text: reason.trim(),
          type: "claimUpdate",
          postId: post._id,
        },
        {
          senderId: actorId,
          receiverId: approved.claimerId,
          title: "Claim approved",
          text: "The finder approved your claim. You can coordinate the return in Findly.",
          type: "claimUpdate",
          postId: post._id,
        },
      ]);
      const activeConversation = await CONVERSATION.findOne({
        claimId: approved._id,
      })
        .select("_id")
        .lean();
      return {
        status: 200,
        claim: approved,
        conversationId: activeConversation?._id || null,
        previousClaimId: currentId,
        notifications,
      };
    } catch (error) {
      await POST.updateOne(
        { _id: post._id, activeClaimId: claim._id },
        { $set: { activeClaimId: currentId } },
      );
      await CLAIM.updateOne(
        { _id: currentId, status: "revoked" },
        {
          $set: {
            status: previous.status,
            decisionReason: previous.decisionReason,
            decidedAt: previous.decidedAt,
            activePairKey: `${post._id}:${previous.claimerId}`,
          },
          $push: {
            statusHistory: historyEntry(
              actorId,
              "revoked",
              previous.status,
              "Approval switch rolled back after an internal error",
            ),
          },
        },
      );
      await CLAIM.updateOne(
        { _id: claim._id, status: "approved" },
        {
          $set: { status: "pending" },
          $unset: { decidedAt: 1 },
          $push: {
            statusHistory: historyEntry(
              actorId,
              "approved",
              "pending",
              "Approval switch rolled back after an internal error",
            ),
          },
        },
      );
      if (oldConversation)
        await CONVERSATION.updateOne(
          { _id: oldConversation._id, readOnlyAt: switchAt },
          {
            $set: {
              "handoff.status": handoff.status || "not_started",
              ...(handoff.cancelledAt
                ? { "handoff.cancelledAt": handoff.cancelledAt }
                : {}),
            },
            $unset: {
              readOnlyAt: 1,
              readOnlyReason: 1,
              ...(handoff.cancelledAt ? {} : { "handoff.cancelledAt": 1 }),
            },
          },
        );
      throw error;
    }
  }
  const locked = await POST.findOneAndUpdate(
    {
      _id: post._id,
      status: "active",
      $or: [{ activeClaimId: null }, { activeClaimId: { $exists: false } }],
    },
    { $set: { status: "claimed", activeClaimId: claim._id } },
    { new: true },
  );
  if (!locked)
    return { status: 409, message: "The item is no longer available" };
  const approved = await CLAIM.findOneAndUpdate(
    { _id: claim._id, status: "pending" },
    {
      $set: {
        status: "approved",
        finderId: post.postedBy,
        decisionReason: String(reason).trim(),
        decidedAt: new Date(),
      },
      $push: {
        statusHistory: historyEntry(actorId, "pending", "approved", reason),
      },
    },
    { new: true },
  );
  if (!approved) {
    await POST.updateOne(
      { _id: post._id, activeClaimId: claim._id },
      { $set: { status: "active", activeClaimId: null } },
    );
    return { status: 409, message: "Claim changed; refresh and retry" };
  }
  const conversation = await CONVERSATION.findOneAndUpdate(
    { claimId: approved._id },
    {
      $setOnInsert: {
        claimId: approved._id,
        postId: post._id,
        finderId: post.postedBy,
        claimantId: approved.claimerId,
      },
    },
    { upsert: true, new: true },
  );
  const notification = await MESSAGE.create({
    senderId: actorId,
    receiverId: approved.claimerId,
    title: "Claim approved",
    text: "The finder approved your claim. You can coordinate the return in Findly.",
    type: "claimUpdate",
    postId: post._id,
  });
  return {
    status: 200,
    claim: approved,
    conversationId: conversation._id,
    notifications: [notification],
  };
}

export { decisionStatuses };

export async function recordClaimTransition({
  claimId,
  actorId,
  from,
  to,
  reason = "",
}) {
  if (!decisionStatuses.includes(to)) throw new Error("Invalid claim status");
  const decision = [
    "approved",
    "rejected",
    "cancelled",
    "revoked",
    "returned",
    "disputed",
    "closed",
  ].includes(to);
  const terminal = [
    "rejected",
    "cancelled",
    "revoked",
    "returned",
    "closed",
  ].includes(to);
  return CLAIM.findOneAndUpdate(
    { _id: claimId, status: from },
    {
      $set: {
        status: to,
        ...(reason ? { decisionReason: reason } : {}),
        ...(decision ? { decidedAt: new Date() } : {}),
      },
      ...(terminal ? { $unset: { activePairKey: 1 } } : {}),
      $push: { statusHistory: historyEntry(actorId, from, to, reason) },
    },
    { new: true },
  );
}
