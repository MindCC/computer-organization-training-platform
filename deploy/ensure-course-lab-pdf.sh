#!/usr/bin/env bash
set -euo pipefail

if command -v "${COURSE_LAB_SOFFICE:-soffice}" >/dev/null &&
  command -v fc-list >/dev/null && [[ -n $(fc-list :lang=zh) ]]; then
  exit 0
fi

echo '[deploy] 安装讲义 PDF 导出所需的 LibreOffice Writer 和中文字体'
apt-get update
DEBIAN_FRONTEND=noninteractive apt-get install -y --no-install-recommends libreoffice-writer fonts-noto-cjk
