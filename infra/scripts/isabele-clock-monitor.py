#!/usr/bin/env python3
"""Sonda somente leitura: não altera NTP, relógio nem containers."""
import json
import os
import socket
import struct
import subprocess
import tempfile
import time
from pathlib import Path

SERVIDORES = ("ntp3.locaweb.com.br", "ntp2.locaweb.com.br")
EPOCH = 2208988800
DESTINO = Path("/var/lib/isabele-clock-monitor/status.json")

def consultar(servidor):
    ip = socket.gethostbyname(servidor)
    with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
        s.settimeout(4)
        s.connect((ip, 123))
        p = bytearray(48)
        p[0] = 0x23
        t1 = time.time()
        t1_ntp = t1 + EPOCH
        struct.pack_into("!II", p, 40, int(t1_ntp), int(t1_ntp % 1 * 2**32))
        m1 = time.monotonic()
        s.send(p)
        r = s.recv(512)
        t4 = time.time()
        if abs((t4 - t1) - (time.monotonic() - m1)) > 0.1:
            raise ValueError("relogio alterado durante sonda")
        if (len(r) < 48 or r[24:32] != p[40:48] or r[0] & 7 != 4
                or r[0] >> 6 == 3 or not 1 <= r[1] <= 15):
            raise ValueError("resposta NTP invalida")
        def ts(pos):
            sec, frac = struct.unpack_from("!II", r, pos)
            return sec - EPOCH + frac / 2**32
        t2, t3 = ts(32), ts(40)
        atraso = (t4 - t1) - (t3 - t2)
        if t2 < 0 or t3 < t2 or not -0.01 <= atraso <= 1:
            raise ValueError("amostra NTP invalida")
        return ((t2 - t1) + (t3 - t4)) / 2

def classificar(sincronizado, desvio):
    if not sincronizado or desvio is None or abs(desvio) > 5:
        return "critico"
    return "alerta" if abs(desvio) > 1 else "normal"

def executar():
    try:
        sincronizado = subprocess.run(
            ["timedatectl", "show", "-p", "NTPSynchronized", "--value"],
            capture_output=True, text=True, timeout=5, check=True
        ).stdout.strip() == "yes"
    except (OSError, subprocess.SubprocessError):
        sincronizado = False
    amostras = []
    for servidor in SERVIDORES:
        try:
            amostras.append(consultar(servidor))
        except (OSError, ValueError):
            pass
    # Em caso de divergência, escolher o maior desvio absoluto é conservador.
    desvio = max(amostras, key=abs) if amostras else None
    estado = classificar(sincronizado, desvio)
    dado = {"versao": 1, "timestamp": time.time(), "sincronizado": sincronizado,
            "desvio_s": None if desvio is None else round(desvio, 6),
            "fontes_responderam": len(amostras), "estado": estado}
    DESTINO.parent.mkdir(mode=0o755, parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(mode="w", dir=DESTINO.parent, delete=False) as arquivo:
        temporario = arquivo.name
        try:
            json.dump(dado, arquivo, allow_nan=False)
            arquivo.flush()
            os.fsync(arquivo.fileno())
            os.fchmod(arquivo.fileno(), 0o644)
            os.replace(temporario, DESTINO)
        finally:
            if os.path.exists(temporario):
                os.unlink(temporario)
    # Journal, inclusive estados críticos; nenhum dado privado.
    print(json.dumps(dado), flush=True)
    if estado != "normal":
        print("ALERTA NTP: " + estado, flush=True)
    return 0

if __name__ == "__main__":
    raise SystemExit(executar())
