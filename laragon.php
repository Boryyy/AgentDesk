<?php
header('Cache-Control: no-store');
header("Content-Security-Policy: default-src 'none'; frame-ancestors 'none'");
if (!in_array($_SERVER['REMOTE_ADDR'], ['127.0.0.1','::1'], true)
    || !in_array($_SERVER['HTTP_HOST'], ['localhost','127.0.0.1','agentdesk.test'], true)
    || !in_array($_SERVER['REQUEST_METHOD'], ['GET','HEAD'], true)
    || isset($_SERVER['HTTP_X_FORWARDED_FOR'])) {
    http_response_code(403);
    exit;
}
function deskRunning(): bool {
    $s = @fsockopen('127.0.0.1',4747,$errno,$errstr,0.4);
    if (!$s) return false;
    stream_set_timeout($s,1);
    fwrite($s,"GET /api/health HTTP/1.0\r\nHost: 127.0.0.1:4747\r\nConnection: close\r\n\r\n");
    $body = stream_get_contents($s,2048);
    fclose($s);
    return str_contains($body, '{"app":"AgentDesk"}');
}
$root = getenv('AGENTDESK_HOME') ?: (getenv('USERPROFILE') . DIRECTORY_SEPARATOR . 'AgentDesk');
if (!deskRunning() && is_file($root . '/start.ps1')) {
    $proc = proc_open(['powershell.exe','-NoProfile','-NonInteractive','-WindowStyle','Hidden','-ExecutionPolicy','Bypass','-File',$root . '/start.ps1','-NoBrowser'],
      [['file','NUL','r'],['file','NUL','w'],['file','NUL','w']],$pipes,null,null,['bypass_shell'=>true]);
    if (is_resource($proc)) proc_close($proc);
}
if (!deskRunning()) {
    http_response_code(503);
    exit('Start AgentDesk from T3 or run AgentDesk.cmd and refresh.');
}
header('Location: http://127.0.0.1:4747/');
