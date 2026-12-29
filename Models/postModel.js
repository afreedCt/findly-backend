import mongoose from "mongoose";
import USER from "./userModel.js";

const postSchema = new mongoose.Schema(
  {
    title: {
      type: String,
      required: true,
    },
    description: {
      type: String,
      required: true,
    },
    location: {
      type: String,
      required: true,
    },
    date: {
      type: Date,
      // required:true
    },
    type: {
      type: String,
      enum: ["found", "lost"],
    },
    category: {
      type: String,
      enum: [
        "Electronics",
        "Documents",
        "Accessories",
        "Wallets and bags",
        "Clothing",
        "Keys",
        "Pets",
        "Vehicles",
        "Other",
      ],
      default: "Other",
    },
    venue: { type: String, maxlength: 160 },
    area: { type: String, maxlength: 160 },
    timeRange: { type: String, maxlength: 100 },
    characteristics: { type: String, maxlength: 2000, select: false },
    postImage: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: ["active", "claimed", "returned", "removed"],
      default: "active",
    },
    postedBy: {
      type: mongoose.Schema.Types.ObjectId,
      ref: USER,
      // required:true
    },
    activeClaimId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "claims",
      default: null,
      index: true,
    },
  },
  { timestamps: true },
);
postSchema.index({ type: 1, status: 1, category: 1, createdAt: -1 });
postSchema.index({ location: 1, type: 1, status: 1 });

// postSchema.index(
//   { title: "text", description: "text", location: "text" },
//   { weights: { title: 5, description: 3, location: 1 } }
// );

const POST = mongoose.model("posts", postSchema);

export default POST;
