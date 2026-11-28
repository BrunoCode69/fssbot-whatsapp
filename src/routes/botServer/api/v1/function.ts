import { type Request, type Response } from "express";

import { ServerResponse } from "../../../../utils/server";

export default async (req: Request, res: Response) => {
  try {
    const { key, args } = req.body;

    if (!key || !args || !Array.isArray(args)) {
      ServerResponse.send(res, ServerResponse.generate(400, "Invalid request", {}), (req as any)["botServer"].options);

      return;
    }

    if (typeof (req as any)["botServer"].bot[key] != "function") {
      ServerResponse.send(res, ServerResponse.generate(400, "Key not is function", {}), (req as any)["botServer"].options);

      return;
    }

    const value = await (req as any)["botServer"].bot[key](...args);

    ServerResponse.send(res, ServerResponse.generate(200, "OK", { value }), (req as any)["botServer"].options);
  } catch (error) {
    ServerResponse.send(res, ServerResponse.generateError(error), (req as any)["botServer"].options);
  }
};
