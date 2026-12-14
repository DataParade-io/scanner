<?php

use Illuminate\Support\Facades\Route;
use App\Http\Controllers\Api\Admin\Servers\StartupController;

Route::put('/servers/{server}/startup', StartupController::class);
Route::get('/orders', [OrderController::class, 'index']);
