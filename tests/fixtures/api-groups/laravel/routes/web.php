<?php
use Illuminate\Support\Facades\Route;

Route::get('/orders', [OrderController::class, 'index']);
Route::post('/orders', [OrderController::class, 'store']);
Route::get('/invoices', 'InvoiceController@index');
Route::get('/health', function () { return 'ok'; });
