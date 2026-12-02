<?php

namespace App\Http\Controllers;

use DB;
use View;
use Response;

use App\Http\Repos;
use App\Http\Models\Manifest;
use App\Services\PDFService;
use Illuminate\Http\Request;


class ManifestController extends Controller {
    private const PDF_OPTIONS = ['margins' => [25, 10, 20, 10]];

    public function __construct() {
        $this->middleware('auth');
    }

    public function delete(Request $req, $manifestId) {
        $manifestRepo = new Repos\ManifestRepo();
        $manifest = $manifestRepo->GetById($manifestId);
        if($req->user()->cannot('delete', $manifest))
            abort(403);

        // Rolls back on any failure, including a refusal to forgive untraceable chargebacks
        DB::transaction(fn() => $manifestRepo->delete($manifestId));

        return response()->json([
            'success' => true
        ]);
    }

    public function download(Request $req, $manifestIds) {
        $manifestIds = $this->parseManifestIds($manifestIds);

        if(count($manifestIds) > 50)
            abort(413, 'Currently unable to package more than 50 manifests at a time. Please select 50 or fewer and try again. Aplogies for any inconvenience');

        return (new PDFService())->downloadResponse($this->preparePdfs($req, $manifestIds), 'manifests-' . time() . '.zip', self::PDF_OPTIONS);
    }

    public function getDriversToManifest(Request $req) {
        if($req->user()->cannot('create', Manifest::class))
            abort(403);

        $manifestModelFactory = new Manifest\ManifestModelFactory();
        $drivers = $manifestModelFactory->GetDriverListModel($req);

        return json_encode($drivers);
    }

    public function getModel(Request $req, $manifestId) {
        $manifestRepo = new Repos\ManifestRepo();
        $manifest = $manifestRepo->GetById($manifestId);

        if(!$manifest)
            abort(404);

        if($req->user()->cannot('view', $manifest))
            abort(403);

        $manifestModelFactory = new Manifest\ManifestModelFactory();
        $model = $manifestModelFactory->GetById($req->user(), $manifestId);

        return json_encode($model);
    }

    public function index(Request $req) {
        $manifestModelFactory = new Manifest\ManifestModelFactory();
        $user = $req->user();
        if($user->cannot('viewAny', Manifest::class))
            abort(403);
        elseif($user->can('manifests.view.*'))
            $model = $manifestModelFactory->ListAll($req);
        elseif($user->employee && $user->employee->is_driver)
            $model = $manifestModelFactory->ListAll($req, $user->employee->employee_id);
        else
            abort(403);

        $queryRepo = new Repos\QueryRepo();
        $queries = $queryRepo->GetByTable('manifests');

        return response()->json([
            'succcess' => true,
            'data' => $model,
            'queries' => $queries
        ]);
    }

    public function print(Request $req, $manifestIds) {
        $manifestIds = $this->parseManifestIds($manifestIds);

        if(count($manifestIds) > 50)
            abort(413, 'Currently unable to package more than 50 manifests at a time. Please select 50 or fewer and try again. Apologies for any inconvenience');

        $views = $this->preparePdfs($req, $manifestIds);
        $fileName = (count($views) > 1 ? 'Manifests.' . time() : array_key_first($views)) . '.pdf';

        $PDFService = new PDFService();

        return $PDFService->inlineResponse($PDFService->create($views, self::PDF_OPTIONS), $fileName);
    }

    public function regather(Request $req, $manifestId) {
        if($req->user()->cannot('create', Manifest::class))
            abort(403);

        $manifestRepo = new Repos\ManifestRepo();

        DB::beginTransaction();

        $manifestRepo->Regather($manifestId);

        DB::commit();

        $manifestModelFactory = new Manifest\ManifestModelFactory();
        $model = $manifestModelFactory->GetById($req->user(), $manifestId);

        return json_encode($model);
    }

    public function store(Request $req) {
        if($req->user()->cannot('create', Manifest::class))
            abort(403);

        $validationRules = ['employees' => 'required|array|min:1', 'start_date' => 'required|date', 'end_date' => 'required|date|after:' . $req->start_date];
        $validationMessages = ['employees.required' => 'You must select at least one driver to manifest'];

        $this->validate($req, $validationRules, $validationMessages);

        $manifestRepo = new Repos\ManifestRepo();

        DB::beginTransaction();

        $startDate = (new \DateTime($req->start_date))->format('Y-m-d');
        $endDate = (new \DateTime($req->end_date))->format('Y-m-d');

        $manifestRepo->Create($req->employees, $startDate, $endDate);

        DB::commit();

        return response()->json([
            'success' => true
        ]);
    }

    /**
     * Private functions
     */

    /**
     * Turns the comma-separated id list from the URL into integers, rejecting anything else.
     * The routes already constrain the pattern; this keeps the controller safe on its own.
     */
    private function parseManifestIds($manifestIds) {
        $ids = array_filter(explode(',', $manifestIds), fn($id) => $id !== '');
        foreach($ids as $id)
            if(!ctype_digit($id))
                abort(404);

        return array_values(array_map('intval', $ids));
    }

    /**
     * PDFService views for each manifest, keyed by file name (Driver_Name-<manifest id>).
     */
    private function preparePdfs(Request $req, $manifestIds) {
        $manifestModelFactory = new Manifest\ManifestModelFactory();

        $withoutBills = isset($req->without_bills);

        $views = array();

        $manifestRepo = new Repos\ManifestRepo();

        foreach($manifestIds as $manifestId) {
            // Authorize before building the model - building it runs the overview queries
            $manifest = $manifestRepo->GetById($manifestId);
            if(!$manifest)
                abort(404);
            if($req->user()->cannot('view', $manifest))
                abort(403);

            $model = $manifestModelFactory->GetById($req->user(), $manifestId);

            $fileName = $model->employee->contact->first_name . '_' . $model->employee->contact->last_name . '-' . $model->manifest->manifest_id;
            $fileName = preg_replace('/\s+/', '_', $fileName);
            $fileName = preg_replace('/[&.\/\\:*?"<>| ]/', '', $fileName);

            $views[$fileName] = [
                'body' => view('manifests.manifest_pdf', ['model' => $model, 'withoutBills' => $withoutBills])->render(),
                'header' => view('manifests.manifest_pdf_header', compact('model'))->render(),
                'footer' => view('manifests.manifest_pdf_footer')->render(),
            ];
        }

        return $views;
    }
}

?>
