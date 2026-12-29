import CLAIM from "../Models/claimModel.js";
import POST from "../Models/postModel.js";

export const addClaimController = async (req, res, next) => {
  try {
    const { message, postId, verificationAnswers = "" } = req.body;
    if (
      !postId ||
      !message?.trim() ||
      message.length > 2000 ||
      verificationAnswers.length > 3000
    ) {
      return res
        .status(422)
        .json({ success: false, message: "Valid claim details are required" });
    }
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
    const duplicate = await CLAIM.exists({
      postId,
      claimerId: req.userId,
      status: { $in: ["pending", "approved"] },
    });
    if (duplicate)
      return res
        .status(409)
        .json({
          success: false,
          message: "You already have an active claim for this post",
        });
    const claim = await CLAIM.create({
      claimerId: req.userId,
      postId,
      message: message.trim(),
      verificationAnswers: verificationAnswers.trim(),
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
      .select("postId claimerId message status createdAt updatedAt")
      .populate({
        path: "postId",
        select: "title type location status postImage postedBy",
      })
      .populate({ path: "claimerId", select: "username profilePic" })
      .sort({ createdAt: -1 })
      .limit(200)
      .lean();
    return res.json({ success: true, claims });
  } catch (error) {
    next(error);
  }
};

export const updateClaimController = async (req, res, next) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    if (!["approved", "rejected", "cancelled"].includes(status))
      return res
        .status(422)
        .json({ success: false, message: "Invalid claim transition" });
    const claim = await CLAIM.findById(id);
    if (!claim)
      return res
        .status(404)
        .json({ success: false, message: "Claim not found" });
    const post = await POST.findById(claim.postId).select("postedBy status");
    if (!post)
      return res
        .status(404)
        .json({ success: false, message: "Post not found" });
    const isOwner = String(post.postedBy) === String(req.userId);
    const isClaimer = String(claim.claimerId) === String(req.userId);
    const isAdmin = req.user?.role === "admin";
    if (
      status === "cancelled"
        ? !isClaimer && !isOwner && !isAdmin
        : !isOwner && !isAdmin
    )
      return res.status(403).json({ success: false, message: "Forbidden" });
    if (
      claim.status !== "pending" &&
      !(status === "cancelled" && claim.status === "approved")
    )
      return res
        .status(409)
        .json({ success: false, message: "Claim is no longer pending" });
    if (status === "approved") {
      const lockedPost = await POST.findOneAndUpdate(
        { _id: post._id, status: "active" },
        { $set: { status: "claimed" } },
        { new: true },
      );
      if (!lockedPost)
        return res
          .status(409)
          .json({ success: false, message: "Post is no longer available" });
    }
    const updatedClaim = await CLAIM.findOneAndUpdate(
      { _id: id, status: claim.status },
      { $set: { status } },
      { new: true },
    ).select("postId claimerId message status createdAt updatedAt");
    if (!updatedClaim)
      return res
        .status(409)
        .json({ success: false, message: "Claim changed concurrently" });
    if (status === "approved")
      await CLAIM.updateMany(
        { postId: post._id, _id: { $ne: id }, status: "pending" },
        { $set: { status: "rejected" } },
      );
    if (status === "cancelled" && claim.status === "approved")
      await POST.updateOne(
        { _id: post._id, status: "claimed" },
        { $set: { status: "active" } },
      );
    return res.json({ success: true, updatedClaim });
  } catch (error) {
    next(error);
  }
};
