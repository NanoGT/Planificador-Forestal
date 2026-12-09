"""Arma el index.html de un solo archivo a partir de src/ y datos/.

Uso:
    python build.py                                   # ejemplo Cerro Las Espinas -> index.html
    python build.py --datos datos/otro.json --salida otro.html

El resultado es un único HTML con el motor, la interfaz y los datos embebidos:
funciona en GitHub Pages, como artifact o abierto desde el disco (file://).
Solo usa la biblioteca estándar de Python.
"""
import argparse
import pathlib
import re
import sys

RAIZ = pathlib.Path(__file__).resolve().parent


def leer(ruta):
    return (RAIZ / ruta).read_text(encoding="utf-8")


def armar(datos):
    plantilla = leer("src/plantilla.html")
    piezas = {
        "<!-- @motor -->": leer("src/engine.js"),
        "<!-- @datos -->": leer(datos),
        "<!-- @app -->": leer("src/app.js"),
    }
    for marca, texto in piezas.items():
        if re.search(r"</script", texto, re.I):
            sys.exit(f"Error: el contenido para {marca} incluye '</script' y rompería el HTML.")
        if plantilla.count(marca) != 1:
            sys.exit(f"Error: la plantilla debe tener exactamente una marca {marca}.")
        plantilla = plantilla.replace(marca, texto)
    return plantilla


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--datos", default="datos/cerro_las_espinas.json", help="JSON del predio (formato de preparar_datos_app.py)")
    ap.add_argument("--salida", default="index.html", help="HTML a generar")
    a = ap.parse_args()
    html = armar(a.datos)
    salida = RAIZ / a.salida
    salida.write_text(html, encoding="utf-8", newline="")
    print(f"{a.salida}: {len(html.encode('utf-8')) / 1e6:.2f} MB")


if __name__ == "__main__":
    main()
