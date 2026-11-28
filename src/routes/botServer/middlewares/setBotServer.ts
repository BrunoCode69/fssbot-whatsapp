import { type NextFunction, type Request, type Response } from "express";

import type { BotServer } from "../../../bot/BotServer";

export default (botServer: BotServer) => {
  return (req: Request, res: Response, next: NextFunction) => {
    Object.defineProperty(req, "botServer", {
      get() {
        return botServer;
      },
      set(value) {
        botServer = value;
      },
    });

    return next();
  };
};
