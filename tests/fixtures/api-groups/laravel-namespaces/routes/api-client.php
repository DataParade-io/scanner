<?php

use Illuminate\Support\Facades\Route;
use App\Http\Controllers\Api\Client\Servers\StartupController;

Route::get('/servers/{server}/startup', [StartupController::class, 'index']);
Route::put('/servers/{server}/startup/variable', [StartupController::class, 'update']);
