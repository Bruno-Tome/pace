// What a POSIX shell makes of a command line, for the Node tests: the words a program would get as its arguments. Node-only (it runs `sh`).

import { execFileSync } from 'node:child_process'

/** The words `sh` reads in `command`, each as the program gets it: quotes taken off, nothing run that the command does not itself run */
export function shellWords(command: string): string[] {
  const out = execFileSync('sh', ['-c', `for w in ${command}; do printf '%s\\0' "$w"; done`], { encoding: 'utf8' })
  return out.split('\0').slice(0, -1)
}
