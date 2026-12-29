import POST from "../Models/postModel.js";
import CLAIM from "../Models/claimModel.js";
import MESSAGE from "../Models/messageModel.js";
import MATCH_NOTIFICATION from "../Models/matchNotificationModel.js";
import mongoose from "mongoose";

const normalize = (value = "") =>
  String(value)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter(
      (word) =>
        word.length > 1 &&
        !["the", "and", "with", "for", "from", "near"].includes(word),
    );
const similarity = (left, right) => {
  const a = new Set(normalize(left));
  const b = new Set(normalize(right));
  if (!a.size || !b.size) return 0;
  let common = 0;
  for (const item of a) if (b.has(item)) common++;
  return common / new Set([...a, ...b]).size;
};
export const scoreMatch = (lost, found) => {
  const category = lost.category && lost.category === found.category ? 1 : 0;
  const title = similarity(lost.title, found.title);
  const description = similarity(
    `${lost.title} ${lost.description}`,
    `${found.title} ${found.description}`,
  );
  const location = Math.max(
    similarity(lost.location, found.location),
    similarity(lost.area, found.area),
  );
  const days =
    lost.date && found.date
      ? Math.abs(new Date(lost.date) - new Date(found.date)) / 86400000
      : null;
  const date = days === null ? 0 : Math.max(0, 1 - days / 15);
  return Math.round(
    category * 20 + title * 35 + description * 15 + location * 20 + date * 10,
  );
};

export const addPostController = async (req, res, next) => {
  try {
    const {
      title,
      description,
      location,
      type,
      date,
      category,
      venue,
      area,
      timeRange,
      characteristics,
    } = req.body;
    if (
      !req.file ||
      !title?.trim() ||
      title.length > 120 ||
      !description?.trim() ||
      description.length > 2000 ||
      !location?.trim() ||
      location.length > 160 ||
      !["lost", "found"].includes(type) ||
      (type === "found" && !characteristics?.trim())
    )
      return res.status(422).json({
        success: false,
        message:
          "Complete the required report fields and private verification detail for found items",
      });
    const post = await POST.create({
      title: title.trim(),
      description: description.trim(),
      location: location.trim(),
      type,
      date,
      category,
      venue,
      area,
      timeRange,
      characteristics,
      postedBy: req.userId,
      postImage: req.file.filename,
    });
    res.status(201).json({
      success: true,
      message: "Report published",
      post: { ...post.toObject(), characteristics: undefined },
    });
  } catch (error) {
    next(error);
  }
};

export const getAllPostsController = async (req, res, next) => {
  try {
    const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 24));
    const filter = { status: { $ne: "removed" } };
    if (["lost", "found"].includes(req.query.type))
      filter.type = req.query.type;
    if (req.query.category) filter.category = req.query.category;
    if (typeof req.query.location === "string" && req.query.location.trim()) {
      const escapedLocation = req.query.location
        .trim()
        .slice(0, 120)
        .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
      filter.location = { $regex: escapedLocation, $options: "i" };
    }
    if (req.query.from || req.query.to) {
      filter.date = {};
      if (req.query.from) filter.date.$gte = new Date(req.query.from);
      if (req.query.to) filter.date.$lte = new Date(req.query.to);
    }
    const terms = normalize(req.query.search || "");
    if (terms.length)
      filter.$or = terms.slice(0, 8).flatMap((term) =>
        ["title", "description", "location", "area", "venue"].map((field) => ({
          [field]: {
            $regex: term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
            $options: "i",
          },
        })),
      );
    if (req.query.cursor) {
      try {
        const cursor = JSON.parse(
          Buffer.from(String(req.query.cursor), "base64url").toString("utf8"),
        );
        const createdAt = new Date(cursor.createdAt);
        if (
          !mongoose.isValidObjectId(cursor.id) ||
          Number.isNaN(createdAt.getTime())
        )
          throw new Error("Invalid cursor");
        filter.$and = [
          ...(filter.$and || []),
          {
            $or: [
              { createdAt: { $lt: createdAt } },
              { createdAt, _id: { $lt: cursor.id } },
            ],
          },
        ];
      } catch {
        return res
          .status(422)
          .json({ success: false, message: "Invalid post cursor" });
      }
    }
    const records = await POST.find(filter)
      .select("-characteristics")
      .populate({ path: "postedBy", select: "username profilePic" })
      .sort({ createdAt: -1, _id: -1 })
      .limit(limit + 1)
      .lean();
    const hasMore = records.length > limit;
    const posts = records.slice(0, limit);
    const last = posts.at(-1);
    const nextCursor =
      hasMore && last
        ? Buffer.from(
            JSON.stringify({ createdAt: last.createdAt, id: last._id }),
            "utf8",
          ).toString("base64url")
        : null;
    res.json({
      success: true,
      posts,
      limit,
      hasMore,
      nextCursor,
    });
  } catch (error) {
    next(error);
  }
};

export const updatePostController = async (req, res, next) => {
  try {
    const post = await POST.findById(req.params.id).select("postedBy status");
    if (!post)
      return res
        .status(404)
        .json({ success: false, message: "Post not found" });
    if (
      String(post.postedBy) !== String(req.userId) &&
      req.user?.role !== "admin"
    )
      return res.status(403).json({ success: false, message: "Forbidden" });
    if (post.status !== "active")
      return res
        .status(409)
        .json({ success: false, message: "Only active reports can be edited" });
    const fields = [
      "title",
      "description",
      "location",
      "type",
      "date",
      "category",
      "venue",
      "area",
      "timeRange",
      "characteristics",
    ];
    const update = Object.fromEntries(
      fields
        .filter((key) => req.body[key] !== undefined)
        .map((key) => [key, req.body[key]]),
    );
    if (req.file) update.postImage = req.file.filename;
    const updatedPost = await POST.findByIdAndUpdate(post._id, update, {
      new: true,
      runValidators: true,
    }).select("-characteristics");
    res.json({ success: true, post: updatedPost });
  } catch (error) {
    next(error);
  }
};

export const deletePostController = async (req, res, next) => {
  try {
    const post = await POST.findById(req.params.id).select("postedBy status");
    if (!post)
      return res
        .status(404)
        .json({ success: false, message: "Post not found" });
    if (
      String(post.postedBy) !== String(req.userId) &&
      req.user?.role !== "admin"
    )
      return res.status(403).json({ success: false, message: "Forbidden" });
    if (post.status === "returned")
      return res.status(409).json({
        success: false,
        message: "Returned reports cannot be removed",
      });
    await POST.updateOne(
      { _id: post._id, status: post.status },
      { $set: { status: "removed" } },
    );
    await CLAIM.updateMany(
      { postId: post._id, status: "pending" },
      { $set: { status: "cancelled" } },
    );
    res.json({ success: true, message: "Report removed" });
  } catch (error) {
    next(error);
  }
};

export const guestPostsController = async (req, res, next) => {
  try {
    const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 4));
    const posts = await POST.find({ status: "active" })
      .select("-characteristics")
      .sort({ createdAt: -1 })
      .limit(limit)
      .lean();
    res.json({ success: true, posts });
  } catch (error) {
    next(error);
  }
};

export const restorePostController = async (req, res, next) => {
  try {
    if (req.user?.role !== "admin")
      return res.status(403).json({ success: false, message: "Forbidden" });
    if (req.body.status !== "active")
      return res.status(422).json({
        success: false,
        message: "Only active restoration is supported",
      });
    const post = await POST.findOneAndUpdate(
      { _id: req.params.id, status: "removed" },
      { status: "active" },
      { new: true },
    ).select("-characteristics");
    if (!post)
      return res
        .status(409)
        .json({ success: false, message: "Report is not removed" });
    res.json({ success: true, post });
  } catch (error) {
    next(error);
  }
};

export const matchedPostController = async (req, res, next) => {
  try {
    const lost = await POST.findOne({
      _id: req.params.id,
      type: "lost",
      status: "active",
    })
      .select("title description location area category date postedBy")
      .lean();
    if (!lost)
      return res
        .status(404)
        .json({ success: false, message: "Active lost report not found" });
    if (
      String(lost.postedBy) !== String(req.userId) &&
      req.user?.role !== "admin"
    )
      return res.status(403).json({ success: false, message: "Forbidden" });
    const candidates = await POST.find({
      _id: { $ne: lost._id },
      type: "found",
      status: "active",
    })
      .select(
        "title description location area category date postImage postedBy createdAt",
      )
      .sort({ createdAt: -1 })
      .limit(1000)
      .lean();
    const ranked = candidates
      .map((post) => ({ ...post, score: scoreMatch(lost, post) }))
      .filter((post) => post.score >= 12)
      .sort(
        (a, b) =>
          b.score - a.score || new Date(b.createdAt) - new Date(a.createdAt),
      );
    for (const match of ranked
      .filter((post) => post.score >= 65)
      .slice(0, 20)) {
      const result = await MATCH_NOTIFICATION.updateOne(
        {
          sourcePostId: lost._id,
          matchedPostId: match._id,
          receiverId: match.postedBy,
        },
        {
          $setOnInsert: {
            sourcePostId: lost._id,
            matchedPostId: match._id,
            receiverId: match.postedBy,
          },
        },
        { upsert: true },
      );
      if (result.upsertedCount)
        await MESSAGE.create({
          senderId: lost.postedBy,
          receiverId: match.postedBy,
          title: "Possible matching lost item",
          text: `A lost-item report may match your found post: ${match.title}`,
          type: "system",
          postId: match._id,
        });
    }
    const page = Math.max(1, Number(req.query.page) || 1);
    const start = (page - 1) * 20;
    res.json({
      success: true,
      matches: ranked.slice(start, start + 20),
      page,
      hasMore: ranked.length > start + 20,
    });
  } catch (error) {
    next(error);
  }
};
