// Derive every brand asset from the original illustration without modifying it.
const fs = require("node:fs/promises");
const path = require("node:path");
const root = path.resolve(__dirname, "../..");
const sharp = require(require.resolve("sharp", { paths: [path.join(root, "server")] }));

function ico(images) {
  const sizes = [16, 24, 32, 48, 64, 128, 256];
  const header = Buffer.alloc(6 + sizes.length * 16);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(sizes.length, 4);
  let offset = header.length;
  for (const [index, size] of sizes.entries()) {
    const entry = 6 + index * 16;
    header[entry] = header[entry + 1] = size === 256 ? 0 : size;
    header.writeUInt16LE(1, entry + 4);
    header.writeUInt16LE(32, entry + 6);
    header.writeUInt32LE(images[size].length, entry + 8);
    header.writeUInt32LE(offset, entry + 12);
    offset += images[size].length;
  }
  return Buffer.concat([header, ...sizes.map(size => images[size])]);
}

function chunk(type, payload) {
  const header = Buffer.alloc(8);
  header.write(type, "ascii");
  header.writeUInt32BE(8 + payload.length, 4);
  return Buffer.concat([header, payload]);
}

async function main() {
  const source = await fs.readFile(path.join(root, "logo.png"));
  const { width, height } = await sharp(source).metadata();
  if (width !== height) throw new Error("OtterLib logo.png must be square.");
  // Keep the spectacles, brush and book in the taskbar crop, even at 16 px.
  const unit = width / 1536;
  const side = Math.round(880 * unit);
  const mask = Buffer.from('<svg width="1024" height="1024" xmlns="http://www.w3.org/2000/svg"><rect x="16" y="16" width="992" height="992" rx="224" fill="white"/></svg>');
  const portrait = await sharp(source)
    .extract({ left: Math.round(300 * unit), top: Math.round(100 * unit), width: side, height: side })
    .resize(1024).ensureAlpha().composite([{ input: mask, blend: "dest-in" }]).png().toBuffer();
  const images = {};
  for (const size of [16, 24, 32, 48, 64, 128, 256, 512, 1024]) {
    images[size] = await sharp(portrait).resize(size).png().toBuffer();
  }
  const macSizes = { icp4: 16, icp5: 32, icp6: 64, ic07: 128, ic08: 256, ic09: 512, ic10: 1024,
    ic11: 32, ic12: 64, ic13: 256, ic14: 512 };
  const macIcons = Object.entries(macSizes).map(([type, size]) => chunk(type, images[size]));
  const windowsIcon = ico(images);
  const illustration = await sharp(source).resize(464).ensureAlpha().composite([{
    input: Buffer.from('<svg width="464" height="464" xmlns="http://www.w3.org/2000/svg"><circle cx="232" cy="232" r="220" fill="white"/></svg>'),
    blend: "dest-in",
  }]).png().toBuffer();
  const preview = await sharp(Buffer.from(`<svg width="1280" height="640" xmlns="http://www.w3.org/2000/svg">
    <rect width="1280" height="640" fill="#FCF5E3"/>
    <path d="M0 530Q210 458 500 535T1000 540T1400 500V640H0Z" fill="#F0DFBE"/>
    <path d="M0 560Q250 505 530 567T1010 570T1400 535V640H0Z" fill="#166760"/>
    <path d="M0 610Q260 550 550 608T1120 594T1400 610V640H0Z" fill="#093739"/>
    <g font-family="Georgia, serif" fill="#093739">
      <text x="535" y="317" font-size="142" font-weight="bold">OtterLib</text>
      <text x="542" y="394" font-size="42">An AI workspace for novelists</text>
    </g>
    <path d="M546 165H674" stroke="#E95839" stroke-width="10"/>
  </svg>`)).composite([{ input: illustration, left: 40, top: 66 }]).png().toBuffer();
  const outputs = {
    "site/public/assets/project-social-preview.png": preview,
    "desktop/builder/app-icon.ico": windowsIcon,
    "desktop/builder/app-icon.icns": chunk("icns", Buffer.concat(macIcons)),
    "desktop/builder/app-icon.png": images[512],
    "client/public/favicon.ico": windowsIcon,
    "client/public/favicon-32x32.png": images[32],
    "client/public/apple-touch-icon.png": images[128],
    "client/public/web-app-icon.png": images[512],
    "site/public/favicon.ico": windowsIcon,
    "site/public/favicon-32.png": images[32],
    "site/src/assets/app-icon.png": images[128],
    "mintlify-docs/images/logo.png": images[128],
    "mintlify-docs/favicon.png": images[32],
  };
  for (const size of [32, 64, 128, 256, 512]) outputs[`desktop/builder/app-icon-${size}.png`] = images[size];
  for (const [file, bytes] of Object.entries(outputs)) await fs.writeFile(path.join(root, file), bytes);
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
