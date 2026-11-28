import { type Request, type Response } from "express";

import { ServerResponse } from "../../../../utils/server";

export default (req: Request, res: Response) => {
  try {
    ServerResponse.send(res, ServerResponse.generate(200, `PING ${new Date().toISOString()}`, {}), (req as any)["botServer"].options);
  } catch (error) {
    ServerResponse.send(res, ServerResponse.generateError(error), (req as any)["botServer"].options);
  }
};
