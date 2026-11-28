import { type Request, type Response } from "express";

import { ServerResponse } from "../../../../utils/server";
import nonce from "../../../../utils/nonce";

export default (req: Request, res: Response) => {
  try {
    const { url, id } = req.body;

    if (!url) {
      ServerResponse.send(res, ServerResponse.generate(400, "Invalid url", {}), (req as any)["botServer"].options);

      return;
    }

    const webhook = { id: id || nonce(), url, ping: 0 };

    (req as any)["botServer"].registerWebhook(webhook);

    ServerResponse.send(res, ServerResponse.generate(200, "Webhook registered successfully", webhook), (req as any)["botServer"].options);
  } catch (error) {
    ServerResponse.send(res, ServerResponse.generateError(error), (req as any)["botServer"].options);
  }
};
