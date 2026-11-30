# Fichiers SVG d'exemple

Fichiers réels produits par gentown, à donner au programme de l'ébéniste pour vérifier
qu'il les lit (catégories, formes, unités).

## `gentown-albi-cathedrale-berbie-a4-paysage-orthographique.svg`

- **Vue** : Albi, cathédrale Sainte-Cécile et palais de la Berbie, avec le Tarn au fond, vus
  du sud-est (environ 53° de plongée).
- **Pièce** : A4 paysage, 297 × 210 mm ; projection orthographique ; 1 cm ≈ 8,6 m (1:860) ;
  bâtiments au niveau Simple.
- **Contenu** : parties visibles seulement (format par défaut) : 2 611 formes fermées
  (2 591 `<polygon>`, 20 `<path>` à trous), aucune n'en recouvre une autre ; 473 Ko.
- **Catégories** présentes : `relief` (`terrain`), `vegetation` (`espace-vert`, `arbre`),
  `eau` (`plan-d-eau`), `route` (`route`), `maison` / `immeuble` / `monument` (`mur`,
  `toit`). La cathédrale et la Berbie sont en `monument`, avec `data-id` (identifiant IGN)
  et `data-nom` (« Cathédrale Sainte-Cécile d'Albi », « Palais de la Berbie »).
- **Sans couleur** : `fill="none"`, contours noirs de 0,1 mm. Pour la voir en couleurs,
  cocher « Aperçu en couleurs » à l'export.

Format du fichier : `src/scene/export/README.md`, section « Export SVG ».

Pour refaire le fichier (réseau : IGN et Overpass) :

```sh
GENTOWN_MESURES_ALBI=1 GENTOWN_SVG_EXEMPLE=docs/exemples npx vitest run src/scene/export/svgExample.albi.test.ts
```

Données : bâtiments et relief © IGN – BD TOPO®, RGE ALTI® (licence ouverte Etalab 2.0) ;
rues, eau, végétation © les contributeurs d’OpenStreetMap (ODbL).
