import mongoose from "mongoose";

const conversationSchema = new mongoose.Schema(
  {
    claimId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "claims",
      required: true,
      unique: true,
    },
    postId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "posts",
      required: true,
    },
    finderId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      required: true,
    },
    claimantId: {
      type: mongoose.Schema.Types.ObjectId,
      ref: "users",
      required: true,
    },
    messages: [
      {
        senderId: {
          type: mongoose.Schema.Types.ObjectId,
          ref: "users",
          required: true,
        },
        text: { type: String, required: true, maxlength: 3000 },
        clientMessageId: { type: String, maxlength: 100 },
        readBy: [{ type: mongoose.Schema.Types.ObjectId, ref: "users" }],
        createdAt: { type: Date, default: Date.now },
      },
    ],
    readOnlyAt: Date,
    readOnlyReason: { type: String, maxlength: 1000 },
    handoff: {
      status: {
        type: String,
        enum: [
          "not_started",
          "proposed",
          "agreed",
          "awaiting_confirmation",
          "completed",
          "cancelled",
          "disputed",
        ],
        default: "not_started",
      },
      proposedBy: { type: mongoose.Schema.Types.ObjectId, ref: "users" },
      proposedAt: Date,
      acceptedAt: Date,
      meetingNotes: { type: String, maxlength: 1000 },
      finderGivenAt: Date,
      claimantReceivedAt: Date,
      cancelledAt: Date,
    },
  },
  { timestamps: true },
);
conversationSchema.index({ finderId: 1, updatedAt: -1 });
conversationSchema.index({ claimantId: 1, updatedAt: -1 });

export default mongoose.model("conversations", conversationSchema);
