# Planificador forestal — ejemplo Cerro Las Espinas

Herramienta interactiva para diseñar una plantación forestal buscando el equilibrio entre **protección del suelo** (filas que siguen la curva de nivel, menor riesgo de erosión) y **eficiencia operativa** (menos zonas de trabajo, filas más largas y paralelas).

**Ver el ejemplo:** https://nanogt.github.io/Planificador-Forestal/

## Qué muestra

- Mapa del diseño propuesto: zonas de laboreo, filas de plantación (en rojo las que quedan en riesgo de erosión), exclusiones y curvas de nivel.
- Cuatro controles: ajuste de las zonas al relieve, exigencia del criterio de erosión, corrección de zonas por erosión y margen de protección.
- Indicadores de suelo, operación y superficie, comparación de escenarios y un gráfico suelo frente a operación.

## Datos del ejemplo

- Padrón 30305, Maldonado.
- Modelo Digital del Terreno de IDE Uruguay (2,5 m, vuelo 2017–2019).
- Cartografía de bosque nativo del padrón.

Todo el cálculo corre en el navegador (también en celulares). La página es un único archivo `index.html`.

## Desarrollo

El `index.html` publicado se arma a partir de las fuentes; no se edita a mano.

| Carpeta / archivo | Contenido |
|---|---|
| `src/engine.js` | Motor del modelo (port del toolbox v0.3): zonas, ajuste por erosión, filas |
| `src/app.js` | Interfaz: sliders, mapa, indicadores, escenarios, carga de predios |
| `src/plantilla.html` | HTML y estilos, con las marcas donde se insertan motor, datos y app |
| `datos/` | Predios de ejemplo (JSON de `preparar_datos_app.py`) |
| `build.py` | Arma el HTML de un solo archivo |
| `tests/test_motor.js` | Prueba de regresión del motor contra resultados de referencia |

```bash
python build.py                     # regenera index.html con el ejemplo Cerro Las Espinas
python build.py --datos datos/otro.json --salida otro.html
node tests/test_motor.js            # tiene que dar "✓ Los 8 casos coinciden con la referencia"
```

Si un cambio modifica los resultados a propósito, regenerar la referencia con `node tests/test_motor.js --generar` y explicar el cambio en el commit.
