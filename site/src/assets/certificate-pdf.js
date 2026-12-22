// Draws the certificate PDF: one US Letter page, landscape, laid out like the
// original Google Docs template.

const WIDTH = 792;
const HEIGHT = 612;
const SIZE = 13;
const BOLD_SIZE = 16;
const MARGIN = 60;

const loaded = new Map();
function loadScript(src) {
  if (!loaded.has(src)) {
    loaded.set(src, new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = src;
      script.onload = resolve;
      script.onerror = () => {
        loaded.delete(src);
        reject(new Error('The certificate could not be made. Please check your connection and try again.'));
      };
      document.head.append(script);
    }));
  }
  return loaded.get(src);
}

async function bytes(path) {
  const response = await fetch(path);
  if (!response.ok) throw new Error('The certificate could not be made. Please try again.');
  return response.arrayBuffer();
}

// details: { callsign, year, position, operatorClass, score, awards, date }
export async function makeCertificate(details) {
  const [regularFile, boldFile, logoFile] = await Promise.all([
    bytes('/assets/pdf/roboto-400.woff'), bytes('/assets/pdf/roboto-700.woff'), bytes('/assets/img/certificate-logo.png'),
    loadScript('/assets/pdf/pdf-lib.min.js'), loadScript('/assets/pdf/fontkit.umd.min.js'),
  ]);
  const { PDFDocument, rgb } = window.PDFLib;
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(window.fontkit);
  pdf.setTitle(`TSPOTA Certificate - ${details.callsign} - ${details.year}`);
  pdf.setLanguage('en-US');
  const regular = await pdf.embedFont(regularFile, { subset: true });
  const bold = await pdf.embedFont(boldFile, { subset: true });
  const logo = await pdf.embedPng(logoFile);

  const page = pdf.addPage([WIDTH, HEIGHT]);
  const color = rgb(116 / 255, 102 / 255, 77 / 255);
  page.drawRectangle({ x: 0, y: 0, width: WIDTH, height: HEIGHT, color: rgb(238 / 255, 238 / 255, 238 / 255) });
  page.drawImage(logo, { x: (WIDTH - 101) / 2, y: HEIGHT - 27.5 - 112, width: 101, height: 112 });

  // A centred line of [text, isBold] parts, `top` points down the page to its
  // baseline, made smaller if it would not fit.
  function line(top, parts, size = SIZE, boldSize = BOLD_SIZE) {
    const measure = (scale) => parts.reduce(
      (sum, [text, isBold]) => sum + (isBold ? bold : regular).widthOfTextAtSize(text, (isBold ? boldSize : size) * scale), 0,
    );
    const scale = Math.min(1, (WIDTH - 2 * MARGIN) / measure(1));
    let x = (WIDTH - measure(scale)) / 2;
    for (const [text, isBold] of parts) {
      const font = isBold ? bold : regular;
      const fontSize = (isBold ? boldSize : size) * scale;
      page.drawText(text, { x, y: HEIGHT - top, size: fontSize, font, color });
      x += font.widthOfTextAtSize(text, fontSize);
    }
  }

  const { callsign, year, position, operatorClass, score, awards, date } = details;
  line(177, [['TEXAS STATE PARKS ON THE AIR CERTIFICATE']], 23);
  line(242, [['Presented to '], [callsign, true]]);
  line(303, [['This certifies that '], [callsign, true], [' participated in the '], [String(year), true], [' TSPOTA event,']]);
  line(336, [['achieving '], [position, true], [' in the '], [operatorClass, true], [' category with a score of '], [String(score), true], ['.']]);
  line(395, [['Earned Certificates and Awards:']]);
  const list = awards.length > 0 ? awards : ['None'];
  list.forEach((award, i) => line(425 + i * 26, [[award, true]]));
  line(425 + list.length * 26 + 32, [[`Issued by TSPOTA Organizers | Date: ${date}`]]);
  return pdf.save();
}
