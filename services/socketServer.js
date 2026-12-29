import jwt from "jsonwebtoken";
import mongoose from "mongoose";
import USER from "../Models/userModel.js";
import CLAIM from "../Models/claimModel.js";
import CONVERSATION from "../Models/conversationModel.js";
import {
  canSendConversationMessage,
  isConversationParticipant,
} from "./conversationAccess.js";
import { persistConversationMessage } from "./conversationMessageService.js";

const roomFor = (conversationId) => `conversation:${conversationId}`;
const userRoomFor = (userId) => `user:${userId}`;

export function configureSocketServer(io) {
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth?.token;
      if (typeof token !== "string" || !process.env.JWT_SECRET)
        return next(new Error("Authentication required"));
      const payload = jwt.verify(token, process.env.JWT_SECRET);
      if (!mongoose.isValidObjectId(payload.id))
        return next(new Error("Invalid session"));
      const user = await USER.findById(payload.id)
        .select("role isActive")
        .lean();
      if (!user || user.isActive === false)
        return next(new Error("Account unavailable"));
      socket.data.userId = String(user._id);
      socket.data.role = user.role;
      socket.data.tokenExpiresAt = payload.exp ? payload.exp * 1000 : null;
      next();
    } catch {
      next(new Error("Invalid or expired session"));
    }
  });

  const rateWindow = new Map();
  io.on("connection", (socket) => {
    const userId = socket.data.userId;
    socket.join(userRoomFor(userId));
    socket.use((packet, next) => {
      if (
        socket.data.tokenExpiresAt &&
        Date.now() >= socket.data.tokenExpiresAt
      ) {
        socket.disconnect(true);
        return next(new Error("Session expired"));
      }
      next();
    });
    socket.on(
      "conversation:join",
      async (payload = {}, acknowledge = () => {}) => {
        try {
          const conversationId = String(payload.conversationId || "");
          if (!mongoose.isValidObjectId(conversationId))
            return acknowledge({
              ok: false,
              status: 404,
              message: "Conversation not found",
            });
          const conversation = await CONVERSATION.findById(conversationId)
            .select("finderId claimantId")
            .lean();
          if (!conversation || !isConversationParticipant(conversation, userId))
            return acknowledge({
              ok: false,
              status: 404,
              message: "Conversation not found",
            });
          const user = await USER.findById(userId).select("isActive").lean();
          if (!user || user.isActive === false)
            return acknowledge({
              ok: false,
              status: 401,
              message: "Account unavailable",
            });
          await socket.join(roomFor(conversationId));
          acknowledge({ ok: true, conversationId });
        } catch {
          acknowledge({
            ok: false,
            status: 500,
            message: "Could not join conversation",
          });
        }
      },
    );
    socket.on("conversation:leave", async (payload = {}) => {
      const conversationId = String(payload.conversationId || "");
      if (mongoose.isValidObjectId(conversationId))
        await socket.leave(roomFor(conversationId));
    });
    socket.on(
      "conversation:send",
      async (payload = {}, acknowledge = () => {}) => {
        try {
          const conversationId = String(payload.conversationId || "");
          if (
            !mongoose.isValidObjectId(conversationId) ||
            !socket.rooms.has(roomFor(conversationId))
          )
            return acknowledge({
              ok: false,
              status: 403,
              message: "Join an authorized conversation first",
            });
          const key = `${userId}:${conversationId}`;
          const now = Date.now();
          const recent = (rateWindow.get(key) || []).filter(
            (time) => now - time < 60_000,
          );
          if (recent.length >= 30)
            return acknowledge({
              ok: false,
              status: 429,
              message: "You are sending messages too quickly",
            });
          recent.push(now);
          rateWindow.set(key, recent);
          const result = await persistConversationMessage({
            conversationId,
            userId,
            text: payload.text,
            clientMessageId: payload.clientMessageId,
            io,
          });
          acknowledge({
            ok: true,
            message: result.message,
            duplicate: result.duplicate,
          });
        } catch (error) {
          acknowledge({
            ok: false,
            status: error.status || 500,
            message: error.status ? error.message : "Message could not be sent",
          });
        }
      },
    );
    socket.on("conversation:typing", async (payload = {}) => {
      const conversationId = String(payload.conversationId || "");
      if (
        !mongoose.isValidObjectId(conversationId) ||
        !socket.rooms.has(roomFor(conversationId))
      )
        return;
      const user = await USER.findById(userId).select("isActive").lean();
      if (!user || user.isActive === false) return;
      const conversation = await CONVERSATION.findById(conversationId)
        .select("finderId claimantId readOnlyAt claimId")
        .lean();
      const claim = conversation
        ? await CLAIM.findById(conversation.claimId).select("status").lean()
        : null;
      if (
        !isConversationParticipant(conversation, userId) ||
        !canSendConversationMessage({ conversation, claim })
      )
        return;
      socket
        .to(roomFor(conversationId))
        .emit("conversation:typing", {
          conversationId,
          userId,
          isTyping: Boolean(payload.isTyping),
        });
    });
  });
}
