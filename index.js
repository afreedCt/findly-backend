import express from "express";
import dotenv from "dotenv";
dotenv.config();
import cors from "cors";
import connectDB from "./dbConfig/dbConfig.js";
import authRouter from "./routes/authRouter.js";
import postRouter from "./routes/postRouter.js";
import claimRouter from "./routes/claimRouter.js";
import messageRouter from "./routes/messageRouter.js";
import donationRouter from "./routes/donationRouter.js";
import adminRouter from "./routes/adminRouter.js";
import reportRouter from "./routes/reportRouter.js";
import conversationRouter from "./routes/conversationRouter.js";
import mongoose from "mongoose";
import { createServer } from "node:http";
import { Server as SocketIOServer } from "socket.io";
import { configureSocketServer } from "./services/socketServer.js";

const app = express();

// use middlewares
app.disable("x-powered-by");
app.use((req, res, next) => {
  res.set({
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "no-referrer",
    "Permissions-Policy": "camera=(), microphone=(), geolocation=()",
  });
  next();
});
app.use(express.json({ limit: "1mb" }));
app.use(
  "/uploads",
  express.static("./uploads", { dotfiles: "deny", index: false, maxAge: "1d" }),
);
const requestCounts = new Map();
app.use((req, res, next) => {
  const windowMs = 60_000;
  const limit =
    req.path === "/api/auth/login" || req.path === "/api/auth/register"
      ? 10
      : 180;
  const key = `${req.ip}:${req.path.startsWith("/api/auth") ? "auth" : "api"}`;
  const now = Date.now();
  const entry = requestCounts.get(key);
  if (!entry || now - entry.start >= windowMs)
    requestCounts.set(key, { start: now, count: 1 });
  else if (++entry.count > limit)
    return res.status(429).json({
      success: false,
      message: "Too many requests. Try again shortly.",
    });
  next();
});
// app.use(cors());
// const allowedOrigins = [
//   "http://localhost:5173", // for local development
//   "https://findly-frontend.vercel.app/", // for deployed frontend
// ];

// app.use(
//   cors({
//     origin: allowedOrigins,
//     credentials: true,
//   })
// );

const allowedOrigins = (process.env.CORS_ORIGINS || "http://localhost:5173")
  .split(",")
  .map((value) => value.trim().replace(/\/$/, ""))
  .filter(Boolean);
app.use(
  cors({
    origin: allowedOrigins,
    methods: ["GET", "POST", "PUT", "DELETE"],
    credentials: true,
  }),
);

app.use("/api/auth", authRouter);
app.use("/api/post", postRouter);
app.use("/api/claim", claimRouter);
app.use("/api/message", messageRouter);
app.use("/api/donation", donationRouter);
app.use("/api/admin", adminRouter);
app.use("/api/report", reportRouter);
app.use("/api/conversations", conversationRouter);

app.get("/health", (req, res) =>
  res.status(mongoose.connection.readyState === 1 ? 200 : 503).json({
    status:
      mongoose.connection.readyState === 1 ? "ok" : "database unavailable",
  }),
);
app.use((error, req, res, next) => {
  console.error(error?.message || "Request failed");
  if (error?.name === "ValidationError" || error?.name === "CastError")
    return res
      .status(422)
      .json({ success: false, message: "Invalid request data" });
  if (error?.name === "MulterError")
    return res.status(422).json({ success: false, message: "Invalid upload" });
  res.status(500).json({ success: false, message: "Internal server error" });
});

const port = process.env.PORT || 3000;
connectDB();
const server = createServer(app);
const io = new SocketIOServer(server, {
  cors: { origin: allowedOrigins, methods: ["GET", "POST"], credentials: true },
  maxHttpBufferSize: 20_000,
  pingInterval: 25_000,
  pingTimeout: 20_000,
});
configureSocketServer(io);
app.set("io", io);
server.listen(port, () => console.log(`server running at ${port}`));
const shutdown = () =>
  io.close(() => mongoose.disconnect().finally(() => process.exit(0)));
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
