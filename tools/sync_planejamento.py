#!/usr/bin/env python3
"""Copia a página de planejamento de missão de firebase/public/ para receiver/web/.

A fonte única fica em firebase/public/ (é o que o Firebase Hosting publica). O dashboard local
(receiver/) precisa de uma cópia em receiver/web/ para servir a mesma página sem depender da
pasta firebase/. Rode depois de editar planejamento.html ou planejamento-calc.js:

    python tools/sync_planejamento.py            # copia
    python tools/sync_planejamento.py --check    # só confere; sai com código 1 se estiverem diferentes
"""
import os
import shutil
import sys

RAIZ = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ORIGEM = os.path.join(RAIZ, "firebase", "public")
DESTINO = os.path.join(RAIZ, "receiver", "web")
ARQUIVOS = ["planejamento.html", "planejamento-calc.js", "planejamento-mapa.js"]


def igual(a, b):
    if not os.path.isfile(b):
        return False
    with open(a, "rb") as fa, open(b, "rb") as fb:
        return fa.read() == fb.read()


def main():
    so_conferir = "--check" in sys.argv[1:]
    diferentes = [n for n in ARQUIVOS if not igual(os.path.join(ORIGEM, n), os.path.join(DESTINO, n))]
    if so_conferir:
        if diferentes:
            print("Diferentes (rode sem --check para sincronizar):", ", ".join(diferentes))
            return 1
        print("receiver/web e firebase/public estão em sincronia.")
        return 0
    for nome in ARQUIVOS:
        shutil.copyfile(os.path.join(ORIGEM, nome), os.path.join(DESTINO, nome))
        print("copiado:", nome)
    return 0


if __name__ == "__main__":
    sys.exit(main())
