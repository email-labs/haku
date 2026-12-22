"""Answers TXT and MX queries over UDP from a JSON file, for the Compose acceptance tests.

The file maps each name to its records. A TXT record is the list of its character strings, and an
MX record is the name of its host:

    {
      "haku-20261210-ab01ff._domainkey.example.test.": [["v=DKIM1; k=rsa; p=...", ...]],
      "example.test.": ["mx.example.test."]
    }

The file is read for every query, so the test changes answers by rewriting it. A name that is
absent answers NXDOMAIN; a present name without records of the type asked for answers NOERROR
with no answers.
"""

import json
import pathlib
import socket
import struct

RECORDS = pathlib.Path("/fixture/records.json")
TYPE_MX = 15
TYPE_TXT = 16
MX_PREFERENCE = 10
CLASS_IN = 1
RCODE_NXDOMAIN = 3
FLAG_RECURSION_DESIRED = 0x0100
FLAGS_RESPONSE = 0x8400  # QR and AA


def read_question(packet):
    labels = []
    offset = 12
    while True:
        length = packet[offset]
        if length == 0:
            offset += 1
            break
        labels.append(packet[offset + 1 : offset + 1 + length].decode("ascii").lower())
        offset += 1 + length
    qtype, qclass = struct.unpack_from("!HH", packet, offset)
    end = offset + 4
    return ".".join(labels) + ".", qtype, qclass, packet[12:end]


def txt_rdata(strings):
    body = b""
    for string in strings:
        raw = string.encode("utf-8")
        body += bytes([len(raw)]) + raw
    return body


def mx_rdata(host):
    labels = [label.encode("ascii") for label in host.rstrip(".").split(".")]
    name = b"".join(bytes([len(label)]) + label for label in labels) + b"\0"
    return struct.pack("!H", MX_PREFERENCE) + name


def records_of(entries, qtype):
    if qtype == TYPE_TXT:
        return [txt_rdata(entry) for entry in entries if isinstance(entry, list)]
    if qtype == TYPE_MX:
        return [mx_rdata(entry) for entry in entries if isinstance(entry, str)]
    return []


def answer(packet):
    identifier, flags, _qd, _an, _ns, _ar = struct.unpack_from("!HHHHHH", packet, 0)
    name, qtype, qclass, question = read_question(packet)
    table = json.loads(RECORDS.read_text(encoding="utf-8"))
    entries = {key.lower(): value for key, value in table.items()}
    rcode = 0
    records = []
    if name not in entries:
        rcode = RCODE_NXDOMAIN
    elif qclass == CLASS_IN:
        records = records_of(entries[name], qtype)
    response_flags = FLAGS_RESPONSE | (flags & FLAG_RECURSION_DESIRED) | rcode
    header = struct.pack("!HHHHHH", identifier, response_flags, 1, len(records), 0, 0)
    body = b""
    for rdata in records:
        body += b"\xc0\x0c" + struct.pack("!HHIH", qtype, CLASS_IN, 60, len(rdata)) + rdata
    return header + question + body


def main():
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as udp:
        udp.bind(("0.0.0.0", 53))
        while True:
            packet, peer = udp.recvfrom(4096)
            try:
                response = answer(packet)
            except (IndexError, OSError, UnicodeDecodeError, ValueError, struct.error):
                continue
            udp.sendto(response, peer)


if __name__ == "__main__":
    main()
