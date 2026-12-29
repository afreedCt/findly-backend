import mongoose, { mongo } from "mongoose";
import USER from "./userModel.js";
import POST from "./postModel.js";

const historySchema = new mongoose.Schema(
  {
    actorId: { type: mongoose.Schema.Types.ObjectId, ref: USER },
    from: {
      type: String,
      enum: [
        "pending",
        "approved",
        "rejected",
        "cancelled",
        "revoked",
        "handover_pending",
        "returned",
        "disputed",
        "closed",
      ],
    },
    to: {
      type: String,
      enum: [
        "pending",
        "approved",
        "rejected",
        "cancelled",
        "revoked",
        "handover_pending",
        "returned",
        "disputed",
        "closed",
      ],
      required: true,
    },
    reason: { type: String, maxlength: 1000 },
    at: { type: Date, default: Date.now },
  },
  { _id: false },
);

const claimSchema = new mongoose.Schema(
  {
    // postId:{
    //     type:mongoose.Schema.Types.ObjectId,
    //     ref:POST,
    //     required:true
    // },
    postId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: POST,
      required: true,
    },
    claimerId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: USER,
      required: true,
    },
    message: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: [
        "pending",
        "approved",
        "rejected",
        "cancelled",
        "revoked",
        "handover_pending",
        "returned",
        "disputed",
        "closed",
      ],
      default: "pending",
    },
    verificationAnswers: { type: String, maxlength: 3000, select: false },
    finderId: { type: mongoose.Schema.Types.ObjectId, ref: USER },
    activePairKey: { type: String, unique: true, sparse: true },
    evidence: [{ type: String, maxlength: 2048 }],
    decisionReason: { type: String, maxlength: 1000 },
    decidedAt: Date,
    statusHistory: { type: [historySchema], default: [] },
  },
  { timestamps: true },
);

claimSchema.index({ postId: 1, claimerId: 1, status: 1 });

const CLAIM = mongoose.model("claims", claimSchema);

export default CLAIM;
