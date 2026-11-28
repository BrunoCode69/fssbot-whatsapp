import { type Request, type Response } from "express";

import { ServerResponse } from "../../../../utils/server";

export default (req: Request, res: Response) => {
  try {
    const { key, args } = req.body;

    if (!key || !args || !Array.isArray(args) || args.length == 0) {
      ServerResponse.send(res, ServerResponse.generate(400, "Invalid request", {}), (req as any)["botServer"].options);

      return;
    }

    (req as any)["botServer"].bot[key] = args[0];

    ServerResponse.send(res, ServerResponse.generate(200, "OK", {}), (req as any)["botServer"].options);
  } catch (error) {
    ServerResponse.send(res, ServerResponse.generateError(error), (req as any)["botServer"].options);
  }
};
