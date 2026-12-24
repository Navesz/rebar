#!/bin/sh

mkdir -p .git/hooks
cp scripts/pre-commit .git/hooks/pre-commit
echo "hooks instalados"
