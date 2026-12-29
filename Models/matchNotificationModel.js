import mongoose from "mongoose";

const schema = new mongoose.Schema(
  {
    sourcePostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "posts",
      required: true,
    },
    matchedPostId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "posts",
      required: true,
    },
    receiverId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      required: true,
    },
  },
  { timestamps: true },
);
schema.index(
  { sourcePostId: 1, matchedPostId: 1, receiverId: 1 },
  { unique: true },
);
export default mongoose.model("matchNotifications", schema);
