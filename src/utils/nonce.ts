export default function (length: number = 15): string {
  const now = Math.pow(10, 2) * +new Date();

  if (now == (global as any)["rompot-last-nonce-id"]) {
    (global as any)["rompot-last-nonce-repeat"] = ((global as any)["rompot-last-nonce-repeat"] || 0) + 1;
  } else {
    (global as any)["rompot-last-nonce-id"] = now;
    (global as any)["rompot-last-nonce-repeat"] = 0;
  }

  const s = (now + ((global as any)["rompot-last-nonce-repeat"] || 0)).toString();

  return s.substr(s.length - length);
}
