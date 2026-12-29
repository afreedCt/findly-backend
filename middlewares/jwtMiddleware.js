import jwt from "jsonwebtoken";
import USER from "../Models/userModel.js";

export const authenticateToken = async (req, res, next) => {
  const authorization = req.get("authorization") || "";
  const [scheme, token] = authorization.split(" ");
  if (scheme !== "Bearer" || !token || !process.env.JWT_SECRET) {
    return res
      .status(401)
      .json({ success: false, message: "Authentication required" });
  }
  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET);
    req.userId = payload.id;
    const user = await USER.findById(payload.id).select("role isActive").lean();
    if (!user || user.isActive === false)
      return res
        .status(401)
        .json({ success: false, message: "Account unavailable" });
    req.user = user;
    next();
  } catch (error) {
    if (
      error?.name === "JsonWebTokenError" ||
      error?.name === "TokenExpiredError"
    )
      return res
        .status(401)
        .json({ success: false, message: "Invalid or expired session" });
    next(error);
  }
};

export const authorizeRoles =
  (...roles) =>
  async (req, res, next) => {
    try {
      const user = await USER.findById(req.userId)
        .select("role isActive")
        .lean();
      if (!user || user.isActive === false)
        return res
          .status(401)
          .json({ success: false, message: "Account unavailable" });
      if (!roles.includes(user.role))
        return res.status(403).json({ success: false, message: "Forbidden" });
      req.user = user;
      next();
    } catch (error) {
      next(error);
    }
  };

export default authenticateToken;
