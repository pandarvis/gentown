/**
 * Réponses enregistrées du service WFS de la Géoplateforme (https://data.geopf.fr/wfs/ows),
 * couche `BDTOPO_V3:batiment`, centre d'Albi, le 2026-11-27.
 *
 * Fichier généré, réduit à quelques bâtiments représentatifs (attributs demandés par
 * `BATIMENT_PROPERTIES`, coordonnées Lambert-93 en 3D telles que servies) :
 * - BATIMENT0000000339387174 : cathédrale Sainte-Cécile (« Eglise », hauteur 38,3 m) ;
 * - BATIMENT0000000051926497 : « Tour, donjon » ;
 * - BATIMENT0000000339382305 : bâtiment avec une cour intérieure (polygone à trou) ;
 * - BATIMENT0000000339375398 : hauteur et nombre d'étages inconnus (altitude des sommets -1000) ;
 * - BATIMENT0000000339393816 : résidentiel, 2 étages ;
 * - BATIMENT0000000339385284 : résidentiel, 5 étages ;
 * - BATIMENT0000000339394101 : commerce et logements, 3 étages ;
 * - BATIMENT0000000339381863 : annexe, construction légère ;
 * - BATIMENT0000000339386921 : indifférencié, hauteur connue, étages inconnus ;
 * - BATIMENT0000000339375503 : multipolygone à deux parties. La couche n'en contient aucun
 *   à Albi (0 sur 16 927 bâtiments), mais son schéma (gml:MultiSurface) l'autorise : on l'a
 *   assemblé à partir de deux emprises réelles voisines (cette maison et l'annexe
 *   BATIMENT0000000339375587).
 */
import type { GeoBBox } from '../../geo/types';

/** Zone WGS84 qui contient toutes les emprises ci-dessous (marge d'environ 50 m). */
export const ZONE_ALBI_CENTRE: GeoBBox = {"west":2.13707,"south":43.9237,"east":2.1467,"north":43.93351};

/** Réponse GeoJSON complète (une seule page). */
export const RESPONSE_ALBI_CENTRE = {
  "type": "FeatureCollection",
  "features": [
    {
      "type": "Feature",
      "id": "batiment.7027653",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [631088.00005159, 6314754.90474732, 208.9],
              [631087.90005159, 6314753.40474732, 208.9],
              [631088.40005159, 6314751.70474733, 208.9],
              [631089.30005159, 6314750.60474732, 208.9],
              [631090.90005159, 6314749.70474733, 208.9],
              [631092.80005159, 6314749.70474732, 208.9],
              [631093.90005159, 6314750.00474732, 208.9],
              [631095.00005159, 6314750.90474733, 208.9],
              [631095.20005159, 6314751.20474733, 208.9],
              [631098.70005159, 6314751.30474732, 208.9],
              [631097.90005159, 6314750.00474732, 208.9],
              [631097.40005159, 6314748.20474732, 208.9],
              [631097.60005159, 6314746.30474732, 208.9],
              [631098.20005159, 6314744.90474732, 208.9],
              [631099.70005158, 6314743.20474732, 208.9],
              [631101.00005158, 6314742.50474732, 208.9],
              [631102.90005158, 6314742.20474732, 208.9],
              [631104.90005158, 6314742.50474732, 208.9],
              [631106.60005158, 6314743.50474732, 208.9],
              [631107.20005158, 6314744.20474732, 208.9],
              [631138.20005156, 6314743.70474732, 208.9],
              [631148.20005155, 6314743.60474732, 208.9],
              [631169.20005153, 6314743.30474732, 208.9],
              [631173.30005153, 6314743.20474732, 208.9],
              [631189.70005152, 6314743.00474732, 208.9],
              [631197.40005151, 6314747.10474733, 208.9],
              [631201.50005151, 6314754.40474733, 208.9],
              [631201.80005151, 6314763.20474733, 208.9],
              [631197.90005151, 6314770.40474733, 208.9],
              [631190.50005152, 6314774.70474733, 208.9],
              [631186.20005152, 6314774.90474733, 208.9],
              [631166.70005153, 6314775.40474733, 208.9],
              [631159.30005154, 6314775.50474733, 208.9],
              [631107.10005158, 6314776.10474733, 208.9],
              [631106.60005158, 6314776.70474733, 208.9],
              [631104.40005158, 6314777.70474733, 208.9],
              [631102.20005158, 6314777.70474733, 208.9],
              [631100.30005158, 6314776.90474733, 208.9],
              [631099.00005159, 6314775.50474733, 208.9],
              [631098.20005159, 6314773.90474733, 208.9],
              [631098.20005159, 6314771.40474733, 208.9],
              [631098.80005159, 6314770.10474733, 208.9],
              [631098.40005159, 6314769.00474733, 208.9],
              [631094.70005159, 6314769.10474732, 208.9],
              [631093.30005159, 6314769.80474733, 208.9],
              [631091.60005159, 6314769.80474733, 208.9],
              [631090.10005159, 6314769.10474733, 208.9],
              [631088.90005159, 6314767.70474733, 208.9],
              [631088.40005159, 6314765.90474733, 208.9],
              [631088.50005159, 6314764.70474733, 208.9],
              [631089.20005159, 6314763.20474733, 208.9],
              [631089.20005159, 6314756.70474732, 208.9],
              [631088.50005159, 6314756.00474733, 208.9],
              [631088.00005159, 6314754.90474732, 208.9]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339387174",
        "nature": "Eglise",
        "usage_1": "Religieux",
        "usage_2": null,
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": null,
        "hauteur": 38.3,
        "altitude_minimale_sol": 170.6,
        "altitude_minimale_toit": 208.9,
        "altitude_maximale_toit": null,
        "altitude_maximale_sol": null
      }
    },
    {
      "type": "Feature",
      "id": "batiment.21879991",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [631111.70005158, 6314899.30474735, 166.9],
              [631109.60005158, 6314902.90474735, 166.9],
              [631114.10005158, 6314905.40474735, 166.9],
              [631116.30005157, 6314901.90474735, 166.9],
              [631111.70005158, 6314899.30474735, 166.9]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000051926497",
        "nature": "Tour, donjon",
        "usage_1": "Indifférencié",
        "usage_2": null,
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": null,
        "hauteur": 10.4,
        "altitude_minimale_sol": 156.5,
        "altitude_minimale_toit": null,
        "altitude_maximale_toit": null,
        "altitude_maximale_sol": null
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7022994",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [630774.80005183, 6314584.10474729, 177.5],
              [630771.00005183, 6314587.8047473, 177.5],
              [630759.80005184, 6314588.3047473, 177.5],
              [630759.20005184, 6314583.5047473, 177.5],
              [630759.10005184, 6314582.8047473, 177.5],
              [630772.10005183, 6314581.3047473, 177.5],
              [630774.80005183, 6314584.10474729, 177.5]
            ],
            [
              [630760.60005184, 6314587.3047473, 177.5],
              [630763.00005184, 6314587.1047473, 177.5],
              [630762.70005184, 6314583.5047473, 177.5],
              [630760.40005184, 6314583.6047473, 177.5],
              [630760.60005184, 6314587.3047473, 177.5]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339382305",
        "nature": "Indifférenciée",
        "usage_1": "Résidentiel",
        "usage_2": null,
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": 3,
        "hauteur": 7.9,
        "altitude_minimale_sol": 169.6,
        "altitude_minimale_toit": 177.5,
        "altitude_maximale_toit": 178.7,
        "altitude_maximale_sol": 169.9
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7011797",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [630771.20005184, 6315259.90474739, -1000],
              [630773.00005183, 6315263.4047474, -1000],
              [630771.00005184, 6315264.2047474, -1000],
              [630769.40005184, 6315260.7047474, -1000],
              [630771.20005184, 6315259.90474739, -1000]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339375398",
        "nature": "Indifférenciée",
        "usage_1": "Indifférencié",
        "usage_2": null,
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": null,
        "hauteur": null,
        "altitude_minimale_sol": 157.3,
        "altitude_minimale_toit": null,
        "altitude_maximale_toit": null,
        "altitude_maximale_sol": null
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7033707",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [631086.2000516, 6315222.70474739, 170],
              [631080.7000516, 6315217.60474739, 170],
              [631085.5000516, 6315213.60474739, 170],
              [631090.8000516, 6315218.60474739, 170],
              [631086.2000516, 6315222.70474739, 170]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339393816",
        "nature": "Indifférenciée",
        "usage_1": "Résidentiel",
        "usage_2": "Commercial et services",
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": 2,
        "hauteur": 9.8,
        "altitude_minimale_sol": 160.2,
        "altitude_minimale_toit": 170,
        "altitude_maximale_toit": 172.9,
        "altitude_maximale_sol": 160.5
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7025820",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [631344.2000514, 6314665.70474731, 186.6],
              [631339.4000514, 6314669.80474731, 186.6],
              [631344.9000514, 6314676.20474732, 186.6],
              [631350.6000514, 6314672.70474731, 186.6],
              [631344.2000514, 6314665.70474731, 186.6]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339385284",
        "nature": "Indifférenciée",
        "usage_1": "Résidentiel",
        "usage_2": "Commercial et services",
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": 5,
        "hauteur": 16.3,
        "altitude_minimale_sol": 170.3,
        "altitude_minimale_toit": 186.6,
        "altitude_maximale_toit": 188.7,
        "altitude_maximale_sol": 173.1
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7033979",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [631206.90005151, 6315166.20474739, 165],
              [631214.2000515, 6315178.00474739, 165],
              [631220.5000515, 6315173.70474739, 165],
              [631213.2000515, 6315164.20474739, 165],
              [631206.90005151, 6315166.20474739, 165]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339394101",
        "nature": "Indifférenciée",
        "usage_1": "Commercial et services",
        "usage_2": "Résidentiel",
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": 3,
        "hauteur": 11.9,
        "altitude_minimale_sol": 153.1,
        "altitude_minimale_toit": 165,
        "altitude_maximale_toit": 167.2,
        "altitude_maximale_sol": 154.2
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7022584",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [630971.00005168, 6314289.60474725, 178.2],
              [630962.10005168, 6314293.90474726, 178.2],
              [630959.80005169, 6314289.20474726, 178.2],
              [630968.50005168, 6314285.00474725, 178.2],
              [630971.00005168, 6314289.60474725, 178.2]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339381863",
        "nature": "Indifférenciée",
        "usage_1": "Annexe",
        "usage_2": null,
        "construction_legere": true,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": 1,
        "hauteur": 4.9,
        "altitude_minimale_sol": 173.3,
        "altitude_minimale_toit": 178.2,
        "altitude_maximale_toit": 178.7,
        "altitude_maximale_sol": 174
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7027401",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [631418.70005135, 6314957.00474736, 177],
              [631418.50005135, 6314956.80474736, 177],
              [631417.20005135, 6314958.90474736, 177],
              [631418.70005135, 6314957.00474736, 177]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339386921",
        "nature": "Indifférenciée",
        "usage_1": "Indifférencié",
        "usage_2": null,
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": null,
        "hauteur": 16.5,
        "altitude_minimale_sol": 160.4,
        "altitude_minimale_toit": 177,
        "altitude_maximale_toit": 177.7,
        "altitude_maximale_sol": 162.5
      }
    },
    {
      "type": "Feature",
      "id": "batiment.7016555",
      "geometry": {
        "type": "MultiPolygon",
        "coordinates": [
          [
            [
              [630949.0000517, 6315166.50474738, 165.3],
              [630954.5000517, 6315159.10474738, 165.3],
              [630961.00005169, 6315163.60474738, 165.3],
              [630959.40005169, 6315165.80474738, 165.3],
              [630961.70005169, 6315167.40474739, 165.3],
              [630957.9000517, 6315172.70474738, 165.3],
              [630955.7000517, 6315171.10474738, 165.3],
              [630949.0000517, 6315166.50474738, 165.3]
            ]
          ],
          [
            [
              [630967.60005169, 6315162.20474738, 163.1],
              [630971.00005169, 6315164.50474738, 163.1],
              [630967.60005169, 6315169.40474738, 163.1],
              [630964.40005169, 6315167.20474738, 163.1],
              [630967.60005169, 6315162.20474738, 163.1]
            ]
          ]
        ]
      },
      "geometry_name": "geometrie",
      "properties": {
        "cleabs": "BATIMENT0000000339375503",
        "nature": "Indifférenciée",
        "usage_1": "Résidentiel",
        "usage_2": null,
        "construction_legere": false,
        "etat_de_l_objet": "En service",
        "nombre_d_etages": 2,
        "hauteur": 5.1,
        "altitude_minimale_sol": 160.2,
        "altitude_minimale_toit": 165.3,
        "altitude_maximale_toit": 167.1,
        "altitude_maximale_sol": 160.6
      }
    }
  ],
  "totalFeatures": 10,
  "numberMatched": 10,
  "numberReturned": 10,
  "timeStamp": "2026-11-27T17:59:38.909Z",
  "crs": {
    "type": "name",
    "properties": {
      "name": "urn:ogc:def:crs:EPSG::2154"
    }
  }
};

/** Réponse d'erreur du service (HTTP 400, application/xml) pour une couche inconnue. */
export const EXCEPTION_REPORT_UNKNOWN_LAYER = "<?xml version=\"1.0\" encoding=\"UTF-8\"?><ows:ExceptionReport xmlns:xs=\"http://www.w3.org/2001/XMLSchema\" xmlns:ows=\"http://www.opengis.net/ows/1.1\" xmlns:xsi=\"http://www.w3.org/2001/XMLSchema-instance\" version=\"2.0.0\" xsi:schemaLocation=\"http://www.opengis.net/ows/1.1 https://data.geopf.fr/wfs/schemas/ows/1.1.0/owsAll.xsd\">\n  <ows:Exception exceptionCode=\"InvalidParameterValue\" locator=\"typeName\">\n    <ows:ExceptionText>Feature type BDTOPO_V3:batimentx unknown</ows:ExceptionText>\n  </ows:Exception>\n</ows:ExceptionReport>\n";
