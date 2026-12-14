# KIRI IDE 설치 화면 자산을 만든다(새 라이브러리 없이 System.Drawing 으로).
#   build\installer\sidebar.bmp      환영·완료 페이지 왼쪽 그림 164x314, 24비트
#   build\installer\header.bmp       경로·진행 페이지 오른쪽 위 그림 150x57, 24비트
#   build\installer\installer.ico    설치 프로그램 아이콘(앱 아이콘과 같은 마크)
#   build\installer\uninstaller.ico  제거 프로그램 아이콘(파란 삼각형을 회색으로)
# 실행: powershell -NoProfile -ExecutionPolicy Bypass -File scripts\make-installer-art.ps1
# 색은 앱의 디자인 토큰(src\renderer\src\styles\tokens.css), 마크는 build\icon.svg 의 도형, 글꼴은 Pretendard(앱 글꼴).
# build\brand\installer-sidebar.png 가 있으면 사이드바 바탕으로 쓰고, 없으면(저장소에 넣지 않는 원본) 같은 사선 띠를 직접 그린다.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Drawing

$root = Split-Path -Parent $PSScriptRoot
$out = Join-Path $root 'build\installer'
New-Item -ItemType Directory -Force $out | Out-Null

# 디자인 토큰(다크): --app, --float, --t1, --t2, --t3, --ac / 라이트 머리띠: --panel, --t1, --t3, 라이트 --ac
function Get-Color([string]$hex) { return [System.Drawing.ColorTranslator]::FromHtml($hex) }
# (PowerShell 변수는 대소문자를 가리지 않으므로 색표는 $Tok, 그림판은 $cv 로 이름을 나눈다)
$Tok = @{
  app = Get-Color '#0A0A0B'; float = Get-Color '#18181B'; bd2 = Get-Color '#323238'
  t1 = Get-Color '#EDEDEF'; t2 = Get-Color '#A1A1AA'; t3 = Get-Color '#84848E'
  ac = Get-Color '#4F8EF7'; mark = Get-Color '#FAFAFA'
  panel = Get-Color '#FFFFFF'; lt1 = Get-Color '#18181B'; lt3 = Get-Color '#6B6B76'
}

# 글꼴: node_modules 의 Pretendard(앱과 같은 글꼴). 없으면 맑은 고딕
$fonts = New-Object System.Drawing.Text.PrivateFontCollection
$fontDir = Join-Path $root 'node_modules\pretendard\dist\public\static\alternative'
foreach ($name in 'Pretendard-ExtraBold.ttf', 'Pretendard-Medium.ttf') {
  $file = Join-Path $fontDir $name
  if (Test-Path $file) { $fonts.AddFontFile($file) }
}
function Get-Font([float]$size, [System.Drawing.FontStyle]$style) {
  if ($fonts.Families.Length -gt 0) {
    $family = $fonts.Families | Where-Object { $_.IsStyleAvailable($style) } | Select-Object -First 1
    if ($family) { return New-Object System.Drawing.Font($family, $size, $style, [System.Drawing.GraphicsUnit]::Pixel) }
  }
  return New-Object System.Drawing.Font('Malgun Gothic', $size, $style, [System.Drawing.GraphicsUnit]::Pixel)
}

function New-Canvas([int]$w, [int]$h) {
  $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format32bppArgb)
  $g = [System.Drawing.Graphics]::FromImage($bmp)
  $g.SmoothingMode = [System.Drawing.Drawing2D.SmoothingMode]::AntiAlias
  $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
  $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
  $g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
  return @{ bmp = $bmp; g = $g }
}

function Fill-Poly($g, $color, [float[]]$pts) {
  $points = New-Object 'System.Drawing.PointF[]' ($pts.Length / 2)
  for ($i = 0; $i -lt $points.Length; $i++) { $points[$i] = New-Object System.Drawing.PointF($pts[2 * $i], $pts[2 * $i + 1]) }
  $brush = New-Object System.Drawing.SolidBrush($color)
  $g.FillPolygon($brush, $points)
  $brush.Dispose()
}

# build\mark.svg 의 마크(viewBox 20 20 88 88): 흰 평행사변형 + 파란 삼각형. (x, y) 에 한 변 size 크기로
function Draw-Mark($g, [float]$x, [float]$y, [float]$size, $body, $accent) {
  $k = $size / 88.0
  $p = { param([float]$px, [float]$py) @(($x + ($px - 20) * $k), ($y + ($py - 20) * $k)) }
  Fill-Poly $g $body ((& $p 26 34) + (& $p 78 34) + (& $p 50 102) + (& $p 26 102))
  Fill-Poly $g $accent ((& $p 90 26) + (& $p 102 26) + (& $p 102 94) + (& $p 62 94))
}

# 글자 사이를 벌려 쓴다(앱 시작 화면의 "KIRI  I D E" 처럼). 다 쓴 뒤의 오른쪽 끝 x 를 돌려준다
function Draw-Spaced($g, [string]$text, $font, $color, [float]$x, [float]$y, [float]$gap) {
  $brush = New-Object System.Drawing.SolidBrush($color)
  $fmt = [System.Drawing.StringFormat]::GenericTypographic
  foreach ($ch in $text.ToCharArray()) {
    $s = [string]$ch
    $g.DrawString($s, $font, $brush, $x, $y, $fmt)
    $x += $g.MeasureString($s, $font, 1000, $fmt).Width + $gap
  }
  $brush.Dispose()
  return $x - $gap
}
function Measure-Spaced($g, [string]$text, $font, [float]$gap) {
  $fmt = [System.Drawing.StringFormat]::GenericTypographic
  $w = 0.0
  foreach ($ch in $text.ToCharArray()) { $w += $g.MeasureString([string]$ch, $font, 1000, $fmt).Width + $gap }
  return $w - $gap
}

# 24비트 BMP 로 저장(NSIS 는 알파 채널이 있는 BMP 를 제대로 그리지 못한다)
function Save-Bmp24($bmp, [string]$path) {
  $rgb = New-Object System.Drawing.Bitmap($bmp.Width, $bmp.Height, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
  $g = [System.Drawing.Graphics]::FromImage($rgb)
  $g.DrawImageUnscaled($bmp, 0, 0)
  $g.Dispose()
  $rgb.Save($path, [System.Drawing.Imaging.ImageFormat]::Bmp)
  $rgb.Dispose()
}

# ── 사이드바 164x314 ──
$W = 164; $H = 314
$cv = New-Canvas $W $H
$g = $cv.g
$g.Clear($Tok.app)
$brandBg = Join-Path $root 'build\brand\installer-sidebar.png'
if (Test-Path $brandBg) {
  # 브랜드 원본(세로 그림)을 높이에 맞춰 덮고 가운데를 쓴다
  $img = [System.Drawing.Image]::FromFile($brandBg)
  $scale = [Math]::Max($W / $img.Width, $H / $img.Height)
  $dw = $img.Width * $scale; $dh = $img.Height * $scale
  $g.DrawImage($img, [float](($W - $dw) / 2), [float]0, [float]$dw, [float]$dh)
  $img.Dispose()
} else {
  # 원본이 없으면 같은 구성(회색 사선 띠, 파란 띠, 흰 실선)을 직접 그린다
  Fill-Poly $g (Get-Color '#2A2B2F') @(0, 0, 164, 0, 164, 8, 0, 128)
  Fill-Poly $g (Get-Color '#1C1D21') @(0, 128, 164, 8, 164, 56, 0, 157)
  Fill-Poly $g $Tok.ac @(0, 157, 164, 56, 164, 88, 0, 168)
  Fill-Poly $g (Get-Color '#1E2026') @(0, 168, 164, 88, 164, 112, 0, 183)
  $pen = New-Object System.Drawing.Pen($Tok.t1, 1.2)
  $g.DrawLine($pen, 0, 183, 164, 112)
  $pen.Dispose()
}
# 아래쪽 어두운 면에 마크와 이름
Draw-Mark $g 18 222 30 $Tok.mark $Tok.ac
$fKiri = Get-Font 24 ([System.Drawing.FontStyle]::Bold)
$fIde = Get-Font 10 ([System.Drawing.FontStyle]::Regular)
$end = Draw-Spaced $g 'KIRI' $fKiri $Tok.t1 19 260 1.5
[void](Draw-Spaced $g 'IDE' $fIde $Tok.t2 ($end + 7) 273 3)
$pen = New-Object System.Drawing.Pen($Tok.ac, 2)
$g.DrawLine($pen, 20, 296, 44, 296)
$pen.Dispose()
$g.Dispose()
Save-Bmp24 $cv.bmp (Join-Path $out 'sidebar.bmp')
$cv.bmp.Dispose()

# ── 머리띠 150x57 (흰 머리띠의 오른쪽에 놓인다) ──
$W = 150; $H = 57
$cv = New-Canvas $W $H
$g = $cv.g
$g.Clear($Tok.panel)
$fKiri = Get-Font 17 ([System.Drawing.FontStyle]::Bold)
$fIde = Get-Font 8 ([System.Drawing.FontStyle]::Regular)
$markSize = 22.0
$wordW = (Measure-Spaced $g 'KIRI' $fKiri 1) + 5 + (Measure-Spaced $g 'IDE' $fIde 2)
$x0 = $W - 12 - ($markSize + 7 + $wordW)
Draw-Mark $g $x0 17.5 $markSize $Tok.lt1 $Tok.ac
$end = Draw-Spaced $g 'KIRI' $fKiri $Tok.lt1 ($x0 + $markSize + 7) 19 1
[void](Draw-Spaced $g 'IDE' $fIde $Tok.lt3 ($end + 5) 27.5 2)
$g.Dispose()
Save-Bmp24 $cv.bmp (Join-Path $out 'header.bmp')
$cv.bmp.Dispose()

# ── 아이콘: build\icon.svg 의 도형(둥근 사각형 + 마크)을 크기별 PNG 로 그려 .ico 에 담는다 ──
function New-IconPng([int]$size, $accent) {
  $cv = New-Canvas $size $size
  $g = $cv.g
  $g.Clear([System.Drawing.Color]::Transparent)
  $k = $size / 128.0
  $r = 28 * $k * 2
  $path = New-Object System.Drawing.Drawing2D.GraphicsPath
  $path.AddArc(0, 0, $r, $r, 180, 90)
  $path.AddArc($size - $r, 0, $r, $r, 270, 90)
  $path.AddArc($size - $r, $size - $r, $r, $r, 0, 90)
  $path.AddArc(0, $size - $r, $r, $r, 90, 90)
  $path.CloseFigure()
  $brush = New-Object System.Drawing.SolidBrush($Tok.float)
  $g.FillPath($brush, $path)
  $brush.Dispose(); $path.Dispose()
  # icon.svg 좌표(0..128)의 마크 = mark.svg 좌표 그대로
  Draw-Mark $g (20 * $k) (20 * $k) (88 * $k) $Tok.mark $accent
  $g.Dispose()
  $ms = New-Object System.IO.MemoryStream
  $cv.bmp.Save($ms, [System.Drawing.Imaging.ImageFormat]::Png)
  $cv.bmp.Dispose()
  return , $ms.ToArray()
}

function Save-Ico([string]$path, $accent) {
  $sizes = 16, 24, 32, 48, 64, 128, 256
  $images = @(foreach ($s in $sizes) { , (New-IconPng $s $accent) })
  $fs = [System.IO.File]::Create($path)
  $w = New-Object System.IO.BinaryWriter($fs)
  $w.Write([UInt16]0); $w.Write([UInt16]1); $w.Write([UInt16]$sizes.Length)
  $offset = 6 + 16 * $sizes.Length
  for ($i = 0; $i -lt $sizes.Length; $i++) {
    $s = $sizes[$i]
    $dim = if ($s -ge 256) { 0 } else { $s }
    $w.Write([Byte]$dim); $w.Write([Byte]$dim); $w.Write([Byte]0); $w.Write([Byte]0)
    $w.Write([UInt16]1); $w.Write([UInt16]32)
    $w.Write([UInt32]$images[$i].Length); $w.Write([UInt32]$offset)
    $offset += $images[$i].Length
  }
  foreach ($img in $images) { $w.Write($img) }
  $w.Dispose(); $fs.Dispose()
}

Save-Ico (Join-Path $out 'installer.ico') $Tok.ac
Save-Ico (Join-Path $out 'uninstaller.ico') $Tok.t3

Get-ChildItem $out -File | Where-Object { $_.Extension -ne '.nsh' } | ForEach-Object { '{0}  {1} bytes' -f $_.Name, $_.Length }
