import { randomUUID } from "node:crypto";
import CONVERSATION from "../Models/conversationModel.js";
import CLAIM from "../Models/claimModel.js";
import MESSAGE from "../Models/messageModel.js";
import USER from "../Models/userModel.js";
import {
  canSendConversationMessage,
  isConversationParticipant,
} from "./conversationAccess.js";

export class ConversationMessageError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export async function persistConversationMessage({
  conversationId,
  userId,
  text,
  clientMessageId,
  io,
}) {
  const cleanText = typeof text === "string" ? text.trim() : "";
  if (!cleanText || cleanText.length > 3000)
    throw new ConversationMessageError(
      422,
      "Message must be 1 to 3000 characters",
    );
  const stableId =
    typeof clientMessageId === "string" &&
    /^[\w-]{8,100}$/.test(clientMessageId)
      ? clientMessageId
      : randomUUID();
  const user = await USER.findById(userId).select("isActive").lean();
  if (!user || user.isActive === false)
    throw new ConversationMessageError(401, "Account unavailable");
  const conversation = await CONVERSATION.findById(conversationId)
    .select("finderId claimantId claimId postId readOnlyAt messages")
    .lean();
  if (!conversation || !isConversationParticipant(conversation, userId))
    throw new ConversationMessageError(404, "Conversation not found");
  const claim = await CLAIM.findById(conversation.claimId)
    .select("status")
    .lean();
  if (!canSendConversationMessage({ conversation, claim }))
    throw new ConversationMessageError(
      409,
      conversation.readOnlyAt
        ? "This conversation is read-only because the claim approval was withdrawn."
        : "This conversation is closed",
    );
  const previousMessage = conversation.messages.find(
    (item) => item.clientMessageId === stableId,
  );
  if (previousMessage)
    return {
      message: previousMessage,
      conversation,
      duplicate: true,
      clientMessageId: stableId,
    };

  const entry = {
    senderId: userId,
    text: cleanText,
    readBy: [userId],
    clientMessageId: stableId,
    createdAt: new Date(),
  };
  const changed = await CONVERSATION.updateOne(
    {
      _id: conversation._id,
      readOnlyAt: { $exists: false },
      "messages.clientMessageId": { $ne: stableId },
    },
    { $push: { messages: entry }, $set: { updatedAt: entry.createdAt } },
  );
  if (!changed.modifiedCount) {
    const latest = await CONVERSATION.findById(conversation._id)
      .select("finderId claimantId claimId postId readOnlyAt messages")
      .lean();
    const duplicate = latest?.messages.find(
      (item) => item.clientMessageId === stableId,
    );
    if (duplicate)
      return {
        message: duplicate,
        conversation: latest,
        duplicate: true,
        clientMessageId: stableId,
      };
    throw new ConversationMessageError(
      latest?.readOnlyAt ? 409 : 409,
      latest?.readOnlyAt
        ? "This conversation is read-only"
        : "Message could not be persisted; reconnect and retry",
    );
  }
  const latest = await CONVERSATION.findById(conversation._id)
    .select("finderId claimantId claimId postId messages")
    .lean();
  const persisted = latest.messages.find(
    (item) => item.clientMessageId === stableId,
  );
  const receiverId =
    String(conversation.finderId) === String(userId)
      ? conversation.claimantId
      : conversation.finderId;
  try {
    const notification = await MESSAGE.create({
      senderId: userId,
      receiverId,
      title: "New claim conversation message",
      text: cleanText.slice(0, 240),
      type: "chat",
      conversationId: conversation._id,
      clientMessageId: `chat:${stableId}`,
    });
    io?.to(`user:${receiverId}`).emit("notification:new", {
      _id: notification._id,
      type: notification.type,
      title: notification.title,
      text: notification.text,
      conversationId: conversation._id,
      createdAt: notification.createdAt,
    });
  } catch (error) {
    console.error(
      "Conversation notification could not be saved:",
      error.message,
    );
  }
  io?.to(`conversation:${conversation._id}`).emit("message:new", persisted);
  return {
    message: persisted,
    conversation: latest,
    duplicate: false,
    clientMessageId: stableId,
  };
}
