param(
    [Parameter(Mandatory=$true)][string]$MarkdownPath,
    [string]$OutputDocxPath = ""
)

$ErrorActionPreference = "Stop"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8

if (-not (Test-Path -LiteralPath $MarkdownPath)) {
    throw "未找到 Markdown 报告文件: $MarkdownPath"
}

if ([string]::IsNullOrWhiteSpace($OutputDocxPath)) {
    $OutputDocxPath = [System.IO.Path]::ChangeExtension($MarkdownPath, ".docx")
}

$mdLines = [System.IO.File]::ReadAllLines((Resolve-Path -LiteralPath $MarkdownPath).Path, [System.Text.Encoding]::UTF8)

function Escape-Xml([string]$s) {
    if ($null -eq $s) { return "" }
    $safe = $s -replace '[\x00-\x08\x0B\x0C\x0E-\x1F]', ''
    return [System.Security.SecurityElement]::Escape($safe)
}

function Clean-InlineMarkdown([string]$s) {
    if ($null -eq $s) { return "" }
    $res = $s -replace '<br\s*/?>', ' / '
    $res = $res -replace '\\\|', '|'
    $res = $res -replace '\*\*([^*]+)\*\*', '$1'
    $res = $res -replace '(?<!\*)\*([^*\r\n]+)\*(?!\*)', '$1'
    $res = $res -replace '`([^`]+)`', '$1'
    return $res.Trim()
}

function Build-ParagraphXml([string]$text, [string]$style = "Normal", [bool]$bold = $false, [string]$color = "000000", [int]$fontSizeHalfPt = 21) {
    $escaped = Escape-Xml $text
    $bTag = if ($bold) { "<w:b/><w:bCs/>" } else { "" }
    $quotePPr = if ($style -eq "Quote") {
        '<w:pBdr><w:left w:val="single" w:sz="12" w:space="8" w:color="8EAADB"/></w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F7F9FC"/><w:ind w:left="320" w:right="120"/>'
    } else {
        ''
    }
    return @"
<w:p>
  <w:pPr>$quotePPr<w:spacing w:before="60" w:after="60" w:line="300" w:lineRule="auto"/></w:pPr>
  <w:r>
    <w:rPr>
      <w:rFonts w:ascii="Microsoft YaHei" w:eastAsia="Microsoft YaHei" w:hAnsi="Microsoft YaHei"/>
      $bTag
      <w:color w:val="$color"/>
      <w:sz w:val="$fontSizeHalfPt"/>
      <w:szCs w:val="$fontSizeHalfPt"/>
    </w:rPr>
    <w:t xml:space="preserve">$escaped</w:t>
  </w:r>
</w:p>
"@
}

function Build-TableXml([System.Collections.Generic.List[string]]$tableLines) {
    $parsedRows = New-Object System.Collections.Generic.List[object]
    $maxCols = 0
    foreach ($tl in $tableLines) {
        $trimmed = $tl.Trim()
        if ($trimmed.StartsWith("|")) { $trimmed = $trimmed.Substring(1) }
        if ($trimmed.EndsWith("|") -and -not $trimmed.EndsWith("\|")) { $trimmed = $trimmed.Substring(0, $trimmed.Length - 1) }
        $cells = [regex]::Split($trimmed, '(?<!\\)\|')
        # 跳过 | :--- | :---: | 分隔行
        $isSep = $true
        foreach ($c in $cells) {
            if ($c.Trim() -notmatch '^:?-{2,}:?$') {
                $isSep = $false
                break
            }
        }
        if ($isSep) { continue }
        if ($cells.Count -gt $maxCols) { $maxCols = $cells.Count }
        $parsedRows.Add($cells)
    }
    if ($parsedRows.Count -eq 0 -or $maxCols -eq 0) { return "" }

    $tblSb = New-Object System.Text.StringBuilder
    [void]$tblSb.AppendLine('<w:tbl>')
    [void]$tblSb.AppendLine('  <w:tblPr>')
    [void]$tblSb.AppendLine('    <w:tblW w:w="5000" w:type="pct"/>')
    [void]$tblSb.AppendLine('    <w:tblBorders>')
    [void]$tblSb.AppendLine('      <w:top w:val="single" w:sz="6" w:space="0" w:color="8EAADB"/>')
    [void]$tblSb.AppendLine('      <w:left w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>')
    [void]$tblSb.AppendLine('      <w:bottom w:val="single" w:sz="6" w:space="0" w:color="8EAADB"/>')
    [void]$tblSb.AppendLine('      <w:right w:val="single" w:sz="4" w:space="0" w:color="BFBFBF"/>')
    [void]$tblSb.AppendLine('      <w:insideH w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>')
    [void]$tblSb.AppendLine('      <w:insideV w:val="single" w:sz="4" w:space="0" w:color="D9D9D9"/>')
    [void]$tblSb.AppendLine('    </w:tblBorders>')
    [void]$tblSb.AppendLine('  </w:tblPr>')
    [void]$tblSb.AppendLine('  <w:tblGrid>')
    $colWidth = [Math]::Max(800, [int](9000 / $maxCols))
    for ($c = 0; $c -lt $maxCols; $c++) {
        [void]$tblSb.AppendLine("    <w:gridCol w:w=`"$colWidth`"/>")
    }
    [void]$tblSb.AppendLine('  </w:tblGrid>')

    for ($r = 0; $r -lt $parsedRows.Count; $r++) {
        $rowCells = $parsedRows[$r]
        $isHeader = ($r -eq 0)
        [void]$tblSb.AppendLine('  <w:tr>')
        for ($c = 0; $c -lt $maxCols; $c++) {
            $rawCell = if ($c -lt $rowCells.Count) { $rowCells[$c] } else { "" }
            $cellText = Escape-Xml (Clean-InlineMarkdown $rawCell)
            $shdXml = if ($isHeader) { '<w:shd w:val="clear" w:color="auto" w:fill="D9E2F3"/>' } else { '' }
            $bXml = if ($isHeader) { '<w:b/><w:bCs/>' } else { '' }
            $colorVal = if ($isHeader) { '1F4E79' } else { '222222' }
            [void]$tblSb.AppendLine("    <w:tc><w:tcPr>$shdXml<w:tcMar><w:top w:w=`"80`" w:type=`"dxa`"/><w:bottom w:w=`"80`" w:type=`"dxa`"/><w:left w:w=`"100`" w:type=`"dxa`"/><w:right w:w=`"100`" w:type=`"dxa`"/></w:tcMar></w:tcPr><w:p><w:pPr><w:spacing w:before=`"40`" w:after=`"40`" w:line=`"260`" w:lineRule=`"auto`"/></w:pPr><w:r><w:rPr><w:rFonts w:ascii=`"Microsoft YaHei`" w:eastAsia=`"Microsoft YaHei`" w:hAnsi=`"Microsoft YaHei`"/>$bXml<w:color w:val=`"$colorVal`"/><w:sz w:val=`"18`"/><w:szCs w:val=`"18`"/></w:rPr><w:t xml:space=`"preserve`">$cellText</w:t></w:r></w:p></w:tc>")
        }
        [void]$tblSb.AppendLine('  </w:tr>')
    }
    [void]$tblSb.AppendLine('</w:tbl>')
    [void]$tblSb.AppendLine((Build-ParagraphXml "" "Normal" $false "000000" 12))
    return $tblSb.ToString()
}

$bodySb = New-Object System.Text.StringBuilder
$tableBuffer = New-Object System.Collections.Generic.List[string]
$inCodeFence = $false

function Flush-TableBuffer {
    if ($tableBuffer.Count -gt 0) {
        $tblXml = Build-TableXml $tableBuffer
        if (-not [string]::IsNullOrWhiteSpace($tblXml)) {
            [void]$bodySb.AppendLine($tblXml)
        }
        $tableBuffer.Clear()
    }
}

foreach ($rawLine in $mdLines) {
    $line = $rawLine.TrimEnd()
    if ($line.TrimStart().StartsWith('```')) {
        Flush-TableBuffer
        $inCodeFence = -not $inCodeFence
        continue
    }
    if (-not $inCodeFence -and $line.TrimStart().StartsWith("|") -and ($line.Split('|').Count -ge 3)) {
        $tableBuffer.Add($line)
        continue
    } else {
        Flush-TableBuffer
    }

    $tLine = $line.TrimStart()
    if ([string]::IsNullOrWhiteSpace($tLine) -or $tLine -eq "---") {
        continue
    }
    if ($inCodeFence) {
        [void]$bodySb.AppendLine((Build-ParagraphXml $line "Code" $false "333333" 19))
    } elseif ($tLine.StartsWith("# ")) {
        [void]$bodySb.AppendLine((Build-ParagraphXml (Clean-InlineMarkdown ($tLine.Substring(2))) "Heading1" $true "1F4E79" 32))
    } elseif ($tLine.StartsWith("## ")) {
        [void]$bodySb.AppendLine((Build-ParagraphXml (Clean-InlineMarkdown ($tLine.Substring(3))) "Heading2" $true "2E75B6" 28))
    } elseif ($tLine.StartsWith("### ")) {
        [void]$bodySb.AppendLine((Build-ParagraphXml (Clean-InlineMarkdown ($tLine.Substring(4))) "Heading3" $true "1F4E79" 24))
    } elseif ($tLine.StartsWith("#### ")) {
        [void]$bodySb.AppendLine((Build-ParagraphXml (Clean-InlineMarkdown ($tLine.Substring(5))) "Heading4" $true "1F4E79" 22))
    } elseif ($tLine.StartsWith("##### ")) {
        [void]$bodySb.AppendLine((Build-ParagraphXml (Clean-InlineMarkdown ($tLine.Substring(6))) "Heading5" $true "333333" 21))
    } elseif ($tLine.StartsWith(">")) {
        $clean = Clean-InlineMarkdown ($tLine.TrimStart('>'))
        if (-not [string]::IsNullOrWhiteSpace($clean)) {
            [void]$bodySb.AppendLine((Build-ParagraphXml "$clean" "Quote" $false "3B4A5A" 20))
        }
    } else {
        $clean = Clean-InlineMarkdown $line
        [void]$bodySb.AppendLine((Build-ParagraphXml $clean "Normal" $false "222222" 21))
    }
}
Flush-TableBuffer

$documentXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
$($bodySb.ToString())
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="851" w:footer="992" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>
"@

$contentTypesXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>
"@

$relsXml = @"
<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>
"@

Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

function Write-ZipEntry($archive, [string]$entryName, [string]$content) {
    $entry = $archive.CreateEntry($entryName)
    $stream = $entry.Open()
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($content)
    $stream.Write($bytes, 0, $bytes.Length)
    $stream.Close()
}

$destination = $ExecutionContext.SessionState.Path.GetUnresolvedProviderPathFromPSPath($OutputDocxPath)
$markdownFullPath = (Resolve-Path -LiteralPath $MarkdownPath).ProviderPath
if ([string]::Equals($destination, $markdownFullPath, [StringComparison]::OrdinalIgnoreCase)) {
    throw 'Word 成品与 Markdown 原稿的路径需要不同。'
}
$folder = [System.IO.Path]::GetDirectoryName($destination)
[void][System.IO.Directory]::CreateDirectory($folder)
$tempDocx = [System.IO.Path]::Combine($folder, '.word-' + [Guid]::NewGuid().ToString('N') + '.tmp')
try {
    $fs = [System.IO.File]::Open($tempDocx, [System.IO.FileMode]::CreateNew)
    try {
        $zip = [System.IO.Compression.ZipArchive]::new($fs, [System.IO.Compression.ZipArchiveMode]::Create, $true)
        try {
            Write-ZipEntry $zip "[Content_Types].xml" $contentTypesXml
            Write-ZipEntry $zip "_rels/.rels" $relsXml
            Write-ZipEntry $zip "word/document.xml" $documentXml
        } finally { $zip.Dispose() }
    } finally { $fs.Dispose() }

    $verification = [System.IO.Compression.ZipFile]::OpenRead($tempDocx)
    try {
        $entry = $verification.GetEntry("word/document.xml")
        if (!$entry) { throw 'Word 文件缺少正文。' }
        $reader = [System.IO.StreamReader]::new($entry.Open())
        try { [xml]$parsed = $reader.ReadToEnd() } finally { $reader.Dispose() }
        if ($parsed.DocumentElement.LocalName -ne 'document') { throw 'Word 正文结构未通过检查。' }
    } finally { $verification.Dispose() }

    [System.IO.File]::Move($tempDocx, $destination, $true)
} finally {
    if ([System.IO.File]::Exists($tempDocx)) { [System.IO.File]::Delete($tempDocx) }
}
Write-Output "已生成并验读 Word 报告 $destination"
