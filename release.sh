#!/usr/bin/env bash
# Release helper: attaches a source ZIP with a top-level folder to an existing GitHub release.
# Usage: bash release.sh v0.8.0
set -euo pipefail

TAG="${1:?用法: bash release.sh v0.8.0}"
NAME="LiveCueDesk-${TAG}"

command -v gh >/dev/null || { echo "需要 GitHub CLI（brew install gh）"; exit 1; }
gh auth status >/dev/null 2>&1 || { echo "gh 未登录：先运行 gh auth login"; exit 1; }

# The tag may have been created on the server by gh release create and not be here yet
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || git fetch --tags --quiet
git rev-parse -q --verify "refs/tags/$TAG" >/dev/null || {
  echo "找不到 tag $TAG（本地和远端都没有）"; exit 1; }

rc=0; python3 -I tools/stamp_flash_version.py --check --git-ref "$TAG" || rc=$?
if [ "$rc" = 1 ]; then
  echo "标签 $TAG 里页面脚本的版本号和 VERSION 不一样，先在提交里跑 python3 -I tools/stamp_flash_version.py 再打标签" >&2; exit 1
elif [ "$rc" != 0 ]; then
  echo "查不了标签 $TAG 里页面脚本的版本号（原因见上一行）。没有 flash/ 的旧标签不用这个脚本补传压缩包" >&2; exit 1
fi

trap 'rm -f "${NAME}.zip"' EXIT   # leave no ZIP behind in the repository root, even on failure
git archive --format=zip --prefix="LiveCueDesk/" -o "${NAME}.zip" "$TAG"
gh release upload "$TAG" "${NAME}.zip" --clobber
echo "已上传 ${NAME}.zip 到 release ${TAG}"
