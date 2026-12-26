"""Reads the part of YAML that Haku's workflows, actions and CI Compose overlay use.

Python's standard library has no YAML parser. This one reads nested mappings and sequences, literal
and folded blocks, one-line flow sequences and scalars, and refuses everything else, such as anchors,
tags or a scalar continued on the next line, rather than guess. Every scalar is a string.
"""

import json
import re

KEY = re.compile(r"""("[^"]*"|'[^']*'|[^\s"'\[\]{}#&*!|>%@`-][^#]*?|-\w[^#]*?):(?:\s+(.*))?$""")
QUOTED = re.compile(r"""("(?:\\.|[^"\\])*"|'(?:''|[^'])*')\s*(?:#.*)?$""")
BLOCK = re.compile(r"([|>])([+-]?)\s*(?:#.*)?$")


class UnsupportedYaml(ValueError):
    """The text is not in the supported part of YAML."""


def parse_yaml(text: str) -> object:
    """The document as dictionaries, lists, strings and None."""
    return _Reader(text).document()


def _scalar(text: str) -> str | None:
    """A quoted or plain scalar, without the comment after it."""
    quoted = QUOTED.match(text)
    if quoted:
        value = quoted[1]
        return json.loads(value) if value[0] == '"' else value[1:-1].replace("''", "'")
    plain = re.split(r"(?:^|\s+)#", text, maxsplit=1)[0].rstrip()
    if plain[:1] in tuple("\"'&*!%@`|>{["):
        raise UnsupportedYaml(f"unsupported value {text!r}")
    return plain or None


def _flow_sequence(text: str) -> list:
    body = re.fullmatch(r"\[(.*)\]\s*(?:#.*)?", text)
    if not body:
        raise UnsupportedYaml(f"unsupported flow sequence {text!r}")
    items = re.findall(r"""\s*("(?:\\.|[^"\\])*"|'(?:''|[^'])*'|[^,"'\[\]{}]+)\s*(?:,|$)""", body[1])
    if re.sub(r"[\s,]", "", "".join(items)) != re.sub(r"[\s,]", "", body[1]):
        raise UnsupportedYaml(f"unsupported flow sequence {text!r}")
    return [_scalar(item.strip()) for item in items]


class _Reader:
    def __init__(self, text: str) -> None:
        self.lines = text.splitlines()
        self.position = 0

    def document(self) -> object:
        value = self.node(self.indent()) if self.peek() is not None else None
        if self.peek() is not None:
            raise self.error("unexpected indentation")
        return value

    def error(self, message: str) -> UnsupportedYaml:
        return UnsupportedYaml(f"line {self.position + 1}: {message}")

    def peek(self) -> str | None:
        """The next line that is neither blank nor a comment, without its indentation."""
        while self.position < len(self.lines):
            line = self.lines[self.position].strip()
            if line and not line.startswith("#"):
                return line
            self.position += 1
        return None

    def indent(self) -> int:
        """The indentation of the line that `peek` returns, or -1 at the end."""
        if self.peek() is None:
            return -1
        line = self.lines[self.position]
        return len(line) - len(line.lstrip(" "))

    def node(self, indent: int) -> object:
        return self.sequence(indent) if self.at_item() else self.mapping(indent)

    def at_item(self) -> bool:
        return (self.peek() or "").startswith("- ")

    def mapping(self, indent: int) -> dict:
        result = {}
        while self.indent() == indent and not self.at_item():
            match = KEY.match(self.peek())
            if not match:
                raise self.error("expected `key: value`")
            key = _scalar(match[1])
            if key in result:
                raise self.error(f"duplicate key {key!r}")
            self.position += 1
            result[key] = self.value(match[2] or "", indent)
        if self.indent() > indent:
            raise self.error("unexpected indentation")
        return result

    def sequence(self, indent: int) -> list:
        result = []
        while self.indent() == indent and self.at_item():
            rest = self.peek()[2:].lstrip()
            if not QUOTED.match(rest) and not rest.startswith("[") and KEY.match(rest):
                # The first key of a mapping is indented by the dash in front of it.
                inner = len(self.lines[self.position]) - len(self.lines[self.position].lstrip(" -"))
                self.lines[self.position] = " " * inner + rest
                result.append(self.mapping(inner))
            else:
                self.position += 1
                result.append(self.value(rest, indent))
        if self.indent() > indent:
            raise self.error("unexpected indentation")
        return result

    def value(self, text: str, indent: int) -> object:
        """The value whose first line holds `text`, under a key or dash indented by `indent`."""
        block = BLOCK.match(text)
        if block:
            return self.block(block[1], block[2], indent)
        if text.startswith("["):
            return _flow_sequence(text)
        scalar = _scalar(text)
        if scalar is not None:
            return scalar
        if self.indent() > indent or (self.indent() == indent and self.at_item()):
            return self.node(self.indent())
        return None

    def block(self, style: str, chomp: str, indent: int) -> str:
        """A literal (`|`) or folded (`>`) block."""
        lines = []
        while self.position < len(self.lines):
            line = self.lines[self.position]
            if line.strip() and len(line) - len(line.lstrip(" ")) <= indent:
                break
            lines.append(line)
            self.position += 1
        while lines and not lines[-1].strip():
            lines.pop()
        width = min((len(line) - len(line.lstrip(" ")) for line in lines if line.strip()), default=0)
        body = (" " if style == ">" else "\n").join(line[width:] for line in lines)
        return body if chomp == "-" or not body else body + "\n"
