<?php

namespace App\Services;

use Illuminate\Support\Facades\Process;
use Illuminate\Support\Str;
use InvalidArgumentException;
use RuntimeException;
use Spatie\Browsershot\Browsershot;
use Symfony\Component\HttpFoundation\HeaderUtils;
use ZipArchive;

/**
 * Renders views (['body' => html, 'header' => html?, 'footer' => html?]) to PDF with Browsershot.
 *
 * Each view is its own print job, because Chrome's header/footer (and its "Page X of Y") cover a whole job: one
 * render per invoice or manifest is what gives each its own header and page count.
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
            // Temp files are named by position, not key: keys can be names, and pdfunite needs them in order anyway
            $paths = [];
            foreach(array_values($views) as $index => $view)
                $paths[] = $this->renderToFile($view, $tmpFolder . $index . '.pdf', $options);

            if(count($paths) === 0)
                throw new InvalidArgumentException('No views to render');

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

            foreach($views as $name => $view) {
                $name = preg_replace('/[^A-Za-z0-9_-]/', '', (string)$name) ?: Str::random(8);
                $zip->addFile($this->renderToFile($view, $tmpFolder . $name . '.pdf', $options), $name . '.pdf');
            }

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

    private function renderToFile($view, $path, $options) {
        $browserShot = $this->browsershot($view['body'], $options);

        if(array_key_exists('header', $view) || array_key_exists('footer', $view))
            $browserShot->showBrowserHeaderAndFooter();
        if(array_key_exists('header', $view))
            $browserShot->headerHtml($view['header']);
        if(array_key_exists('footer', $view))
            $browserShot->footerHtml($view['footer']);

        $browserShot->save($path);

        return $path;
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
