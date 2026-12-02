/**
 * Puppeteer must not download a browser: PDFs render with the system Google Chrome (CHROME_PATH, see .env.example).
 * Its downloads went to the installing user's ~/.cache/puppeteer, which www-data can't read; that's why Puppeteer
 * was pinned at 18 until 2026.
 */
module.exports = {
    skipDownload: true,
};
