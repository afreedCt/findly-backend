import CLAIM from "../Models/claimModel.js";
import POST from "../Models/postModel.js";
import REPORT from "../Models/reportModel.js";

export const addPostController = async (req, res) => {
  const {
    title,
    description,
    location,
    type,
    date,
    category,
    venue,
    area,
    characteristics,
  } = req.body;
  const userId = req.userId;
  if (!req.file)
    return res
      .status(422)
      .json({ success: false, message: "An image is required" });
  try {
    const post = await POST.create({
      title,
      description,
      location,
      type,
      postedBy: userId,
      postImage: req.file.filename,
      date,
      category,
      venue,
      area,
      characteristics,
    });

    res
      .status(201)
      .json({
        success: true,
        message: "successfully created post",
        post: { ...post.toObject(), characteristics: undefined },
      });
  } catch (error) {
    console.log("first", error);
    res
      .status(401)
      .json({ success: false, message: "error to create post", err: error });
  }
};

export const getAllPostsController = async (req, res) => {
  try {
    const { search = "", type, category, page = 1, limit = 24 } = req.query;
    const safeSearch = String(search)
      .slice(0, 100)
      .replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const filter = { status: { $ne: "removed" } };
    if (safeSearch) filter.location = { $regex: safeSearch, $options: "i" };
    if (["lost", "found"].includes(type)) filter.type = type;
    if (category) filter.category = category;
    const posts = await POST.find(filter)
      .select("-characteristics")
      .populate({ path: "postedBy", select: "username profilePic" })
      .sort({ createdAt: -1 })
      .skip((Math.max(1, Number(page)) - 1) * Math.min(50, Number(limit) || 24))
      .limit(Math.min(50, Number(limit) || 24));
    res.status(201).json({
      success: true,
      message: "successfully geting all messages",
      posts,
    });
  } catch (error) {
    res
      .status(401)
      .json({ success: false, message: "error to get all posts", err: error });
  }
};

export const updatePostController = async (req, res) => {
  try {
    const { id } = req.params;
    const {
      title,
      description,
      location,
      type,
      date,
      postImage,
      category,
      venue,
      area,
      characteristics,
    } = req.body;

    const image = req.file ? req.file.filename : postImage;
    const userId = req.userId;

    const existing = await POST.findById(id).select("postedBy status");
    if (!existing)
      return res
        .status(404)
        .json({ success: false, message: "Post not found" });
    if (
      String(existing.postedBy) !== String(userId) &&
      req.user?.role !== "admin"
    )
      return res.status(403).json({ success: false, message: "Forbidden" });
    if (existing.status !== "active")
      return res
        .status(409)
        .json({ success: false, message: "Only active posts can be edited" });
    const updatedPost = await POST.findByIdAndUpdate(
      id,
      {
        title,
        description,
        location,
        type,
        date,
        postImage: image,
        category,
        venue,
        area,
        characteristics,
      },
      { new: true, runValidators: true },
    ).select("-characteristics");
    res.status(201).json({
      success: true,
      message: "post updated successfully",
      post: updatedPost,
    });
  } catch (error) {
    res
      .status(401)
      .json({ success: false, message: "error to update a post", err: error });
  }
};

export const deletePostController = async (req, res) => {
  const { id } = req.params;
  try {
    const post = await POST.findById(id).select("postedBy status");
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
      return res
        .status(409)
        .json({ success: false, message: "Returned posts cannot be removed" });
    const deletedPost = await POST.findOneAndUpdate(
      { _id: id, status: post.status },
      { status: "removed" },
      { new: true },
    );
    await CLAIM.updateMany(
      { postId: id, status: "pending" },
      { $set: { status: "cancelled" } },
    );
    // const deletedPost = await POST.findByIdAndDelete({ _id: id });
    // const deletedClaims=await CLAIM.deleteMany({postId:id})
    // const deletedReports=await REPORT.deleteMany({reportedPost:id})
    res.status(201).json({
      success: true,
      message: "post deleted successfully",
      post: deletedPost,
    });
  } catch (error) {
    res.status(401).json({
      success: false,
      message: "error to delete a project",
      err: error.message,
    });
  }
};

export const guestPostsController = async (req, res) => {
  const limit = Math.min(20, Math.max(1, Number(req.query.limit) || 4));
  try {
    const posts = await POST.find({ status: "active" })
      .select("-characteristics")
      .sort({ createdAt: -1 })
      .limit(limit);
    res.status(201).json({
      success: true,
      message: "successfully geting guest page posts",
      posts,
    });
  } catch (error) {
    res.status(401).json({
      success: false,
      message: "error to get posts for guest page ",
      err: error,
    });
  }
};

export const restorePostController = async (req, res) => {
  const { id } = req.params;
  if (req.body.status !== "active")
    return res
      .status(422)
      .json({
        success: false,
        message: "Only restoration to active is supported",
      });

  try {
    if (req.user?.role !== "admin")
      return res.status(403).json({ success: false, message: "Forbidden" });
    const post = await POST.findOneAndUpdate(
      { _id: id, status: "removed" },
      { status: "active" },
      { new: true },
    );
    if (!post)
      return res
        .status(409)
        .json({
          success: false,
          message: "Only removed posts can be restored",
        });
    res.status(201).json({
      success: true,
      message: "successfully updated post status",
      post,
    });
  } catch (error) {
    res.status(401).json({
      success: false,
      message: "error to update post status for restore ",
      err: error.message,
    });
  }
};

export const matchedPostController = async (req, res) => {
  console.log("inside mathcedcontroller");
  const { id } = req.params;

  try {
    // console.log("postId",id)
    const lostPost = await POST.findOne({ _id: id });
    const { title, description, location, createdAt } = lostPost;

    // console.log("post******",title,description,location,createdAt)
    const dateObj = new Date(createdAt);
    console.log("dateobj : ", dateObj);
    const startDate = new Date(dateObj);
    const endDate = new Date(dateObj);
    startDate.setDate(dateObj.getDate() - 3);
    endDate.setDate(dateObj.getDate() + 3);
    // const matches = await POST.find(
    //   {
    //     type: "found",
    //     location: { $regex: location, $options: "i" },
    //     createdAt: { $gte: startDate, $lte: endDate },
    //     $text: { $search: `${title} ${description}` },
    //   },
    //   {
    //     score: { $meta: "textScore" }, // include text score in output
    //   }
    // ).sort({ score: { $meta: "textScore" } });

    const regexMatches = await POST.find({
      type: "found",
      $or: [
        { title: { $regex: lostPost.title, $options: "i" } },
        { description: { $regex: lostPost.title, $options: "i" } },
        { description: { $regex: lostPost.description, $options: "i" } },
        { location: { $regex: lostPost.location, $options: "i" } },
      ],
    });
    res
      .status(201)
      .json({
        success: true,
        message: "geting matched posts",
        matches: regexMatches,
      });
    // return matches;
  } catch (error) {
    console.log("error to get matched posts : ", error.message);
    res.status(501).json({
      success: false,
      message: "error to get matched posts : ",
      err: error.message,
    });
  }
};
