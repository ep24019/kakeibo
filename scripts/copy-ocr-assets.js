const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');

function copyOcrAssets(outputDirectory) {
  const tesseractPackage = require.resolve('tesseract.js/package.json');
  const tesseractRoot = path.dirname(tesseractPackage);
  const fromTesseract = createRequire(tesseractPackage);
  const coreRoot = path.dirname(fromTesseract.resolve('tesseract.js-core/package.json'));
  const directory = path.join(outputDirectory, 'receipt-ocr', 'v6');
  fs.mkdirSync(directory, { recursive: true });
  for (const file of ['tesseract.min.js', 'worker.min.js', 'tesseract.min.js.LICENSE.txt', 'worker.min.js.LICENSE.txt']) {
    fs.copyFileSync(path.join(tesseractRoot, 'dist', file), path.join(directory, file));
  }
  for (const file of ['tesseract-core-lstm.wasm.js', 'tesseract-core-simd-lstm.wasm.js', 'LICENSE']) {
    fs.copyFileSync(path.join(coreRoot, file), path.join(directory, file));
  }
  for (const language of ['jpn', 'eng']) {
    const languagePackage = require.resolve(`@tesseract.js-data/${language}/package.json`);
    const file = `${language}.traineddata.gz`;
    fs.copyFileSync(path.join(path.dirname(languagePackage), '4.0.0_best_int', file), path.join(directory, file));
  }
  console.log(`Browser OCR assets copied to ${directory}`);
}

if (require.main === module) copyOcrAssets(path.resolve('public'));
module.exports = { copyOcrAssets };
