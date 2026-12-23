"""Copies standard input to standard output without the passwords that the browser tests saw.

The file named by the first argument has one password on each line. It is read again for every line
of input, because the tests add to it while their own output passes through here.
"""

import pathlib
import sys

passwords = pathlib.Path(sys.argv[1])

for line in sys.stdin:
    for password in passwords.read_text(encoding="utf-8").split():
        line = line.replace(password, "[password]")
    print(line, end="", flush=True)
