import ast
import json
import os
import sys
import warnings

sys.stdout.reconfigure(encoding="utf-8")
warnings.simplefilter("ignore")
limit = int(sys.argv[1])
kinds = (ast.FunctionDef, ast.AsyncFunctionDef, ast.ClassDef)


def answers(path):
    if os.path.getsize(path) > limit:
        return {"skipped": "檔案太大"}
    with open(path, encoding="utf-8-sig") as source:
        tree = ast.parse(source.read())
    return {"found": [[n.name, n.lineno - 1, n.end_lineno - 1] for n in ast.walk(tree) if isinstance(n, kinds)]}


for root in sys.argv[2:]:
    for folder, dirs, files in os.walk(root):
        dirs[:] = [d for d in dirs if d not in ("__pycache__", ".git", "node_modules")]
        for name in files:
            if not name.endswith(".py"):
                continue
            path = os.path.join(folder, name)
            try:
                result = answers(path)
            except (SyntaxError, ValueError, RecursionError, OSError):
                result = {"skipped": "語法錯誤或不是 UTF-8"}
            print(json.dumps({"file": path, **result}, ensure_ascii=False))
