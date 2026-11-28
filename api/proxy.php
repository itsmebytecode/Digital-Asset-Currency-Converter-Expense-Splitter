<?php
/**
 * Local CORS Proxy for Frankfurter Exchange Rates API
 *
 * Purpose:
 * The Frankfurter Open Exchange Rates API (api.frankfurter.app) blocks
 * browser-based fetch() calls from http://localhost due to missing
 * Access-Control-Allow-Origin headers. This lightweight PHP proxy
 * forwards requests to Frankfurter and returns the response with
 * proper CORS headers so the front-end modules work correctly.
 *
 * Usage:
 *   GET /EDP/api/proxy.php?endpoint=/currencies
 *   GET /EDP/api/proxy.php?endpoint=/latest&from=USD
 */

header('Content-Type: application/json; charset=utf-8');
header('Access-Control-Allow-Origin: *');
header('Access-Control-Allow-Methods: GET, OPTIONS');
header('Access-Control-Allow-Headers: Content-Type');

// Handle CORS preflight
if ($_SERVER['REQUEST_METHOD'] === 'OPTIONS') {
    http_response_code(204);
    exit;
}

// Only allow GET requests
if ($_SERVER['REQUEST_METHOD'] !== 'GET') {
    http_response_code(405);
    echo json_encode(['error' => 'Method not allowed']);
    exit;
}

// Build the target URL from the query string
$endpoint = isset($_GET['endpoint']) ? trim($_GET['endpoint']) : '';

// Whitelist only the endpoints we need
$allowedEndpoints = ['/currencies', '/latest'];
$isAllowed = false;
foreach ($allowedEndpoints as $allowed) {
    if (strpos($endpoint, $allowed) === 0) {
        $isAllowed = true;
        break;
    }
}

if (!$isAllowed || empty($endpoint)) {
    http_response_code(400);
    echo json_encode(['error' => 'Invalid or missing endpoint parameter']);
    exit;
}

// Forward remaining query params (e.g., from=USD)
$queryParams = $_GET;
unset($queryParams['endpoint']);
$queryString = http_build_query($queryParams);

$baseUrl = 'https://api.frankfurter.app';
$targetUrl = $baseUrl . $endpoint;
if (!empty($queryString)) {
    $targetUrl .= '?' . $queryString;
}

// Make the proxied request
$context = stream_context_create([
    'http' => [
        'method' => 'GET',
        'timeout' => 10,
        'header' => "Accept: application/json\r\n"
    ],
    'ssl' => [
        'verify_peer' => true,
        'verify_peer_name' => true
    ]
]);

$response = @file_get_contents($targetUrl, false, $context);

if ($response === false) {
    http_response_code(502);
    echo json_encode([
        'error' => 'Failed to reach Frankfurter API',
        'target' => $targetUrl
    ]);
    exit;
}

// Forward the upstream status code if available
if (isset($http_response_header)) {
    foreach ($http_response_header as $header) {
        if (preg_match('/^HTTP\/\d\.\d\s+(\d{3})/', $header, $matches)) {
            http_response_code((int)$matches[1]);
        }
    }
}

echo $response;
