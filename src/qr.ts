import qrcode from "qrcode-generator";

/** Generate a self-contained QR code without sending the payload to a service. */
export function createQrSvg(payload: string): string {
  const code = qrcode(0, "M");
  code.addData(payload, "Byte");
  code.make();
  return code.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
}
