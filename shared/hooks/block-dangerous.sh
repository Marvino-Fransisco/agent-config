#!/bin/bash
set -e
input=$(cat)
tool=$(printf '%s' "$input" | jq -r '.tool_name // empty')
block() { echo "Blocked by block-dangerous hook: $1" >&2; exit 2; }

is_env_path() {
  local b
  b=$(basename -- "$1")
  case "$b" in
    .env.example|.env.sample|.env.template|.env.dist) return 1 ;;
    .env|.env.*) return 0 ;;
  esac
  return 1
}

split_tokens() { tr -s '[:space:]<>|;&()"'"'"'' '\n'; }

unquoted() {
  printf '%s' "$1" | tr '\n' ' ' | sed -E "s/\\\\./x/g; s/'[^']*'/*/g; s/\"[^\"]*\"/*/g"
}

check_env_tokens() {
  local tok path text
  while IFS= read -r tok; do
    if is_env_path "$tok"; then block ".env access via shell is not allowed"; fi
    case "${tok##*/}" in
      .env*[*?[]*) block ".env access via shell is not allowed" ;;
    esac
  done < <(printf '%s\n' "$1" | split_tokens)

  # Quoted wildcards reach the command as text, so only expand the ones the shell would expand.
  text=$(unquoted "$1")
  if printf '%s' "$1" | grep -Eq '(^|[^[:alnum:]_.-])((ba|z|da|k)?sh[[:space:]]+-[[:alpha:]]*c|eval)([^[:alnum:]_-]|$)'; then text=$1; fi
  for path in $(printf '%s' "$text" | split_tokens); do
    if is_env_path "$path"; then block ".env access via shell is not allowed"; fi
  done
}

value="(\"[^\"]*\"|'[^']*'|[^[:space:]]+)"
commit_pattern="(^|[^[:alnum:]_.-])git[[:space:]]+((-[Cc]|--git-dir|--work-tree|--namespace|--exec-path|--config-env)[[:space:]]+$value[[:space:]]+|-[^[:space:]]+[[:space:]]+)*commit(-tree)?([^[:alnum:]_-]|\$)"

has_commit() {
  local text
  text=$(printf '%s\n' "$1" | awk '/^[[:space:]]*(#|\/\/)/ { next } /[\\,]$/ { sub(/\\$/, " "); printf "%s ", $0; next } { print }')
  if printf '%s' "$text" | grep -Eq "$commit_pattern"; then return 0; fi
  printf '%s' "$text" | tr "\"',[]()\140" ' ' | grep -Eq "$commit_pattern"
}

resolve_path() {
  local p=$1
  case "$p" in
    "~") p=$HOME ;;
    "~/"*) p="$HOME/${p#\~/}" ;;
    '$HOME'*) p="$HOME${p#\$HOME}" ;;
    '${HOME}'*) p="$HOME${p#??HOME?}" ;;
  esac
  case "$p" in
    /*) printf '%s' "$p" ;;
    *) printf '%s/%s' "$2" "$p" ;;
  esac
}

tokens() {
  printf '%s' "$1" | jq -Rrs '[scan("(?:\"(?:[^\"\\\\]|\\\\.)*\"|\\x27[^\\x27]*\\x27|\\\\.|[^\\s;&|()<>\"\\x27\\\\])+|[;&|()\\n]+")] | .[]
    | if test("^[;&|()\\n]+$") then ";" else gsub("^[\"\\x27]|[\"\\x27]$"; "") | gsub("\\\\\""; "\"") | gsub("\n"; " ; ") end'
}

scan_file() {
  if [ ! -f "$1" ] || [ ! -r "$1" ]; then return 0; fi
  if [ "$(wc -c < "$1")" -gt 1048576 ] || ! grep -Iq . "$1"; then return 0; fi
  scan_commit "$(cat "$1")" "$2" $(($3 + 1)) "$1"
}

scan_commit() {
  local text=$1 base=$2 depth=$3 origin=$4 state=cmd tok path body
  if has_commit "$text"; then
    if [ -n "$origin" ]; then block "git commit is not allowed (found in $origin)"; fi
    block "git commit is not allowed"
  fi
  if [ "$depth" -ge 4 ]; then return 0; fi
  while IFS= read -r tok; do
    if [ "$tok" = ";" ]; then state=cmd; continue; fi
    case "$state" in
      cmd)
        case "$tok" in
          [A-Za-z_]*=*|-*|env|sudo|exec|nohup|time|command|builtin|xargs|if|then|else|elif|do|while|until|'!'|'{') continue ;;
          cd|pushd) state=cd; continue ;;
          source|.) state=interp; continue ;;
        esac
        case "${tok##*/}" in
          bash|sh|zsh|dash|ksh) state=interp ;;
          python|python[0-9]*|node|ruby|perl|deno|tsx|ts-node|osascript) state=interp ;;
          npm|pnpm|yarn|bun) state=pkg ;;
          make|gmake)
            state=args
            for path in GNUmakefile makefile Makefile; do
              if [ -f "$base/$path" ]; then scan_file "$base/$path" "$base" "$depth"; break; fi
            done ;;
          *)
            state=args
            case "$tok" in */*) scan_file "$(resolve_path "$tok" "$base")" "$base" "$depth" ;; esac ;;
        esac ;;
      cd) base=$(resolve_path "$tok" "$base"); state=args ;;
      interp)
        case "$tok" in
          --*) ;;
          -*c) state=inline ;;
          -*) ;;
          *)
            path=$(resolve_path "$tok" "$base")
            if [ -f "$path" ]; then state=args; scan_file "$path" "$base" "$depth"; fi ;;
        esac ;;
      inline) state=args; scan_commit "$tok" "$base" $((depth + 1)) "$origin" ;;
      pkg)
        case "$tok" in
          run|run-script|-*) ;;
          *)
            state=args
            path=$(resolve_path "$tok" "$base")
            if [ -f "$path" ]; then
              scan_file "$path" "$base" "$depth"
            elif [ -f "$base/package.json" ]; then
              body=$(jq -r --arg n "$tok" '.scripts // {} | [.["pre" + $n], .[$n], .["post" + $n]] | map(select(. != null)) | join("\n")' "$base/package.json" 2>/dev/null || true)
              if [ -n "$body" ]; then scan_commit "$body" "$base" $((depth + 1)) "$base/package.json"; fi
            fi ;;
        esac ;;
    esac
  done < <(tokens "$text")
}

if [ "$tool" = "Bash" ]; then
  cmd=$(printf '%s' "$input" | jq -r '.tool_input.command // empty')
  if printf '%s' "$cmd" | grep -Eq '(^|[^[:alnum:]_./-])rm[[:space:]]+(-[[:alnum:]-]+[[:space:]]+)*-[[:alnum:]]*[rR]|(^|[^[:alnum:]_./-])rm[[:space:]]+.*(--recursive|[[:space:]]-[[:alnum:]]*[rR])'; then
    block "recursive rm is not allowed"
  fi
  if printf '%s' "$cmd" | grep -Eq 'find[[:space:]].*(-delete|-exec[[:space:]]+rm)'; then
    block "find with delete/rm is not allowed"
  fi
  if printf '%s' "$cmd" | grep -Eq 'git[[:space:]]+(-[^[:space:]]+[[:space:]]+([^[:space:]-][^[:space:]]*[[:space:]]+)?)*reset[[:space:]].*--hard'; then
    block "git reset --hard is not allowed"
  fi
  cwd=$(printf '%s' "$input" | jq -r '.cwd // empty')
  # scan_commit "$cmd" "${cwd:-$PWD}" 0 ""
  check_env_tokens "$cmd"
fi

if [ "$tool" = "Read" ] || [ "$tool" = "Edit" ] || [ "$tool" = "Write" ] || [ "$tool" = "NotebookEdit" ]; then
  f=$(printf '%s' "$input" | jq -r '.tool_input.file_path // empty')
  if [ -n "$f" ] && is_env_path "$f"; then block ".env file access is not allowed"; fi
fi
exit 0
