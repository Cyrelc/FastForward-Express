<?php

namespace App\Services;

use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use InvalidArgumentException;
use RuntimeException;
use Spatie\Browsershot\Browsershot;
use Symfony\Component\HttpFoundation\HeaderUtils;
use ZipArchive;

/**
 * Renders views (['body' => html, 'header' => html?, 'footer' => html?]) to PDF with headless Chrome.
 *
 * Each view is its own print job, because Chrome's header/footer (and its "Page X of Y") cover a whole job: one
 * render per invoice or manifest is what gives each its own header and page count.
 *
 * Batches: create() and createZip() render every view with one Chrome (resources/node/render-pdfs.cjs). Browsershot
 * started node and Chrome again for each view, about 1.2s apiece before any rendering. createAsUnifiedHtml() is a
 * single job, so it still uses Browsershot.
 *
 * Merging: pdfunite (poppler-utils) joins the files on disk. It keeps links, which FPDI dropped, and doesn't hold
 * every page in PHP's memory.
 */
class PDFService {
    private const DEFAULT_OPTIONS = [
        'margins' => [20, 10, 20, 10],
    ];

    /**
     * Renders each view to its own PDF and merges them, in order, into one. Returns the merged PDF's contents.
     */
    public function create($views, $options = []) {
        $options = array_merge(self::DEFAULT_OPTIONS, $options);
        $tmpFolder = $this->makeTempFolder();

        try {
            if(count($views) === 0)
                throw new InvalidArgumentException('No views to render');

            // Temp files are named by position, not key: keys can be names, and pdfunite needs them in order anyway
            $views = array_values($views);
            $paths = array_map(fn($index) => $tmpFolder . $index . '.pdf', array_keys($views));
            $this->renderAll($views, $paths, $options, $tmpFolder);

            if(count($paths) === 1)
                return file_get_contents($paths[0]);

            $mergedPath = $tmpFolder . 'merged.pdf';
            $this->merge($paths, $mergedPath);

            return file_get_contents($mergedPath);
        } finally {
            $this->cleanUp($tmpFolder);
        }
    }

    /**
     * Renders each view to its own PDF and packs them into a zip, one file per view, named by the view's key.
     * Returns the zip's path: send it with response()->download(...)->deleteFileAfterSend(true).
     */
    public function createZip($views, $options = []) {
        $options = array_merge(self::DEFAULT_OPTIONS, $options);
        $tmpFolder = $this->makeTempFolder();
        $zipPath = tempnam(sys_get_temp_dir(), 'zip');

        try {
            $zip = new ZipArchive();
            if($zip->open($zipPath, ZipArchive::OVERWRITE) !== true)
                throw new RuntimeException('Unable to create zip file ' . $zipPath);

            $paths = [];
            foreach(array_keys($views) as $name) {
                $name = preg_replace('/[^A-Za-z0-9_-]/', '', (string)$name) ?: Str::random(8);
                $paths[$name] = $tmpFolder . $name . '.pdf';
            }
            $this->renderAll(array_values($views), array_values($paths), $options, $tmpFolder);

            foreach($paths as $name => $path)
                $zip->addFile($path, $name . '.pdf');

            // Zip reads the added files on close, so this must happen before they're cleaned up
            if(!$zip->close())
                throw new RuntimeException('Unable to write zip file ' . $zipPath);

            return $zipPath;
        } catch (\Throwable $e) {
            @unlink($zipPath);
            throw $e;
        } finally {
            $this->cleanUp($tmpFolder);
        }
    }

    public function createAsUnifiedHtml($views, $options = []) {
        $defaultOptions = [
            'margins' => [0, 10, 20, 10],
        ];
        $options = array_merge($defaultOptions, $options);

        $htmlDocument = '';
        foreach($views as $key => $view) {
            if(array_key_exists('header', $view))
                $htmlDocument .= $view['header'];
            $htmlDocument .= $view['body'];
        }

        $browserShot = $this->browsershot($htmlDocument, $options);

        // The header and footer come from the last view: callers pass one
        if(array_key_exists('header', $view) || array_key_exists('footer', $view))
            $browserShot->showBrowserHeaderAndFooter();
        if(array_key_exists('header', $view)) {
            $browserShot->marginTop('0mm');
            $browserShot->headerHtml('<span></span>');
        }
        if(array_key_exists('footer', $view))
            $browserShot->footerHtml($view['footer']);

        return $browserShot->pdf();
    }

    /**
     * A download of the views: the PDF itself when there's only one, otherwise a zip of one PDF per view (see createZip).
     */
    public function downloadResponse($views, $zipName, $options = []) {
        if(count($views) === 1)
            return $this->response($this->create($views, $options), array_key_first($views) . '.pdf', 'attachment');

        return response()->download($this->createZip($views, $options), $zipName)->deleteFileAfterSend(true);
    }

    /**
     * A response that shows the PDF in the browser, named $fileName if the user saves it.
     */
    public function inlineResponse($contents, $fileName) {
        return $this->response($contents, $fileName, 'inline');
    }

    private function response($contents, $fileName, $disposition) {
        $fileName = str_replace(['/', '\\', '%', '"'], '', $fileName);
        $asciiFallback = preg_replace('/[^\x20-\x7E]/', '', Str::ascii($fileName)) ?: 'document.pdf';

        return response($contents)
            ->header('Content-Type', 'application/pdf')
            ->header('Content-Disposition', HeaderUtils::makeDisposition($disposition, $fileName, $asciiFallback));
    }

    private function browsershot($html, $options) {
        $browserShot = Browsershot::html($html)
            ->format('Letter')
            ->showBackground(true)
            ->margins(...$options['margins'])
            // Otherwise Browsershot runs `npm root -g` before every render (~0.3s each) to find puppeteer, which
            // node resolves from the project's node_modules regardless
            ->setNodeModulePath(base_path('node_modules'));

        if(array_key_exists('landscape', $options))
            $browserShot->landscape();

        if(config('app.chrome_path') != null)
            $browserShot->setChromePath(config('app.chrome_path'));

        return $browserShot;
    }

    /**
     * Renders $views[i] to $paths[i], all with one Chrome. The same PDF options browsershot() sets.
     */
    private function renderAll(array $views, array $paths, $options, $tmpFolder) {
        [$top, $right, $bottom, $left] = $options['margins'];

        $jobs = [];
        foreach($views as $index => $view) {
            // Views may arrive unrendered (Illuminate\View\View); the script needs strings
            $job = ['html' => (string)$view['body'], 'path' => $paths[$index]];
            if(array_key_exists('header', $view))
                $job['headerTemplate'] = (string)$view['header'];
            if(array_key_exists('footer', $view))
                $job['footerTemplate'] = (string)$view['footer'];
            $jobs[] = $job;
        }

        $request = [
            'chromePath' => config('app.chrome_path'),
            'pdf' => [
                'format' => 'Letter',
                'printBackground' => true,
                'landscape' => array_key_exists('landscape', $options),
                'margin' => ['top' => $top . 'mm', 'right' => $right . 'mm', 'bottom' => $bottom . 'mm', 'left' => $left . 'mm'],
            ],
            'jobs' => $jobs,
        ];

        // In the temp folder, so cleanUp() removes it with the PDFs
        $requestPath = $tmpFolder . 'request.json';
        file_put_contents($requestPath, json_encode($request, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE));

        $started = microtime(true);
        // Browsershot runs node with /usr/local/bin added to PATH; keep that, so Apache finds the same node
        $result = Process::timeout(60 + 15 * count($jobs))
            ->env(['PATH' => getenv('PATH') . ':/usr/local/bin'])
            ->run(['node', resource_path('node/render-pdfs.cjs'), $requestPath]);

        if($result->failed())
            throw new RuntimeException('PDF render failed (exit ' . $result->exitCode() . '): ' . trim($result->errorOutput()));

        Log::debug(sprintf('PDFService rendered %d PDF(s) in %.2fs', count($jobs), microtime(true) - $started));
    }

    private function merge(array $paths, string $outputPath) {
        $result = Process::timeout(120)->run([config('app.pdfunite_path'), ...$paths, $outputPath]);

        if($result->failed())
            throw new RuntimeException('pdfunite failed (exit ' . $result->exitCode() . '): ' . $result->errorOutput());
    }

    /**
     * A folder of its own per run. Named to the second alone, two runs in the same second shared one, so the second
     * mkdir failed - and whichever run finished first deleted the other's files.
     */
    private function makeTempFolder() {
        $folder = storage_path('temp/' . (new \DateTime())->format('Y_m_d_H-i-s_') . Str::random(8) . '/');
        mkdir($folder, 0777, true);

        return $folder;
    }

    private function cleanUp($tempFolder) {
        if (!is_dir($tempFolder)) {
            throw new InvalidArgumentException("$tempFolder must be a directory");
        }
        if (substr($tempFolder, strlen($tempFolder) - 1, 1) != '/') {
            $tempFolder .= '/';
        }
        $files = glob($tempFolder . '*', GLOB_MARK);
        foreach ($files as $file)
            unlink($file);

        rmdir($tempFolder);
    }
}

?>
