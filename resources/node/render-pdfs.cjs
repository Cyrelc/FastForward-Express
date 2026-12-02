/**
 * Renders several HTML documents to PDF with one Chrome. Called by App\Services\PDFService.
 *
 *   node render-pdfs.cjs <request.json>
 *
 * request.json:
 *   {
 *     "chromePath": "/opt/google/chrome/chrome",   // optional: Puppeteer's own Chrome otherwise
 *     "pdf": { "format": "Letter", "printBackground": true, "landscape": false, "margin": { "top": "20mm", ... } },
 *     "jobs": [ { "html": "...", "headerTemplate": "...", "footerTemplate": "...", "path": "/abs/out.pdf" }, ... ]
 *   }
 *
 * Why not Browsershot: it starts node and launches Chrome for every PDF, about 1.2s before any rendering, so a batch
 * of 30 invoices spent most of its time starting browsers. Here Chrome starts once and each job gets a fresh tab.
 *
 * Each job is still its own page.pdf() call, so its header, footer and "Page X of Y" cover that document alone.
 * Launch and PDF options match what PDFService passed to Browsershot (headless shell, sandbox on, same pdf options).
 * Header and footer templates are passed only when the job has them, as Browsershot did: a missing one gets
 * Chrome's default.
 *
 * The documents are self-contained (CSS inlined, no images), so every network and file request is refused. That is
 * stricter than Browsershot, which blocked only local files.
 *
 * Exit code 0 when every PDF was written; otherwise 1, with the reason on stderr.
 */
const fs = require('fs');
const puppeteer = require('puppeteer');

async function main() {
    const requestPath = process.argv[2];
    if (!requestPath)
        throw new Error('Usage: node render-pdfs.cjs <request.json>');

    const request = JSON.parse(fs.readFileSync(requestPath, 'utf8'));
    if (!Array.isArray(request.jobs) || request.jobs.length === 0)
        throw new Error('No jobs to render');

    const browser = await puppeteer.launch({
        headless: 'shell',
        executablePath: request.chromePath || undefined,
        // Large documents take a while inside page.pdf()
        protocolTimeout: 120000,
    });

    try {
        for (const [index, job] of request.jobs.entries()) {
            const page = await browser.newPage();
            try {
                await page.setRequestInterception(true);
                page.on('request', interceptedRequest => {
                    if (interceptedRequest.url().startsWith('data:'))
                        interceptedRequest.continue();
                    else
                        interceptedRequest.abort();
                });

                await page.setContent(job.html, { waitUntil: 'load', timeout: 60000 });

                const pdfOptions = { ...request.pdf, path: job.path };
                if (job.headerTemplate !== undefined || job.footerTemplate !== undefined)
                    pdfOptions.displayHeaderFooter = true;
                if (job.headerTemplate !== undefined)
                    pdfOptions.headerTemplate = job.headerTemplate;
                if (job.footerTemplate !== undefined)
                    pdfOptions.footerTemplate = job.footerTemplate;

                await page.pdf(pdfOptions);
            } catch (error) {
                throw new Error(`Job ${index} (${job.path}): ${error.message}`);
            } finally {
                await page.close();
            }
        }
    } finally {
        await browser.close();
    }
}

main().then(
    () => process.exit(0),
    error => {
        console.error(error.message);
        process.exit(1);
    }
);
