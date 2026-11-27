/**
 * Types du chargement d'une zone : les trois sources (bâtiments IGN, données
 * OpenStreetMap, relief IGN), leur avancement et le résultat `ZoneData`.
 */
import type { LocalFrame } from '../../geo/localFrame';
import type { GeoBBox } from '../../geo/types';
import type { BuildingsResult } from '../buildings';
import type { OsmData } from '../osm';
import type { Heightmap } from '../terrain';

/** Les trois sources de données d'une zone. */
export type ZoneSource = 'batiments' | 'osm' | 'relief';

/** Ordre d'affichage et de lancement des sources. */
export const ZONE_SOURCES: readonly ZoneSource[] = ['batiments', 'osm', 'relief'];

/** Ce que chaque source produit. */
export interface ZoneSourceValues {
  readonly batiments: BuildingsResult;
  readonly osm: OsmData;
  readonly relief: Heightmap;
}

/** Avancement d'une source. */
export type SourceStatus = 'en-attente' | 'en-cours' | 'termine' | 'erreur';

/** Erreur d'une source, avec son message en français prêt à afficher. */
export interface ZoneSourceError {
  readonly message: string;
  /** Type d'erreur du module de la source (`reseau`, `delai-depasse`…), s'il est connu. */
  readonly kind?: string;
  /** Erreur d'origine, pour la console. */
  readonly cause?: unknown;
}

/** État d'une source pendant (et après) le chargement. */
export interface SourceProgress {
  readonly status: SourceStatus;
  /**
   * Nombre d'objets : reçus jusqu'ici pendant le chargement (bâtiments), puis
   * gardés une fois terminé (bâtiments, objets OSM, nœuds du relief).
   */
  readonly count?: number;
  /**
   * Total annoncé pendant le chargement (bâtiments : objets ; relief : tuiles ;
   * OpenStreetMap : parties d'une grande zone découpée).
   */
  readonly total?: number | null;
  /** Pendant le chargement : tuiles du relief reçues, ou parties OpenStreetMap reçues. */
  readonly done?: number;
  /** Vrai si les données viennent du cache local. */
  readonly fromCache?: boolean;
  /** Présente quand `status` vaut `erreur`. */
  readonly error?: ZoneSourceError;
}

/** Avancement des trois sources. */
export type ZoneLoadProgress = Readonly<Record<ZoneSource, SourceProgress>>;

/** Chargement de la zone en cours ou terminé, tel que l'état de l'application le garde. */
export interface ZoneLoadState {
  /**
   * `en-cours` ; `termine` (même si des sources sont en erreur : voir `progress`) ;
   * `erreur` : rien n'a pu être lancé (zone invalide), voir `message`.
   */
  readonly status: 'en-cours' | 'termine' | 'erreur';
  /** Zone en cours de chargement. */
  readonly zone: GeoBBox;
  /** Avancement de chaque source. */
  readonly progress: ZoneLoadProgress;
  /** Vrai si le cache est ignoré (« Recharger les données »). */
  readonly refresh: boolean;
  /** Début du chargement (ms depuis 1970). */
  readonly startedAt: number;
  /** Durée du chargement (ms), une fois fini. */
  readonly durationMs: number | null;
  /** Message d'erreur global, en français, quand `status` vaut `erreur`. */
  readonly message?: string;
}

/** Une attribution à afficher avec les données (condition des licences). */
export interface DataAttribution {
  /** Producteur : « IGN », « OpenStreetMap ». */
  readonly producer: string;
  /** Texte affiché, par exemple « © IGN – BD TOPO®, RGE ALTI® ». */
  readonly text: string;
  /** Lien vers la source ou la licence. */
  readonly url: string;
}

/** Provenance d'une source chargée. */
export interface SourceInfo {
  /** Vrai si les données viennent du cache local, sans appel au service. */
  readonly fromCache: boolean;
  /** Date à laquelle le service a fourni ces données (celle de la mise en cache, le cas échéant). */
  readonly fetchedAt: Date;
}

/**
 * Données d'une zone, prêtes pour la génération 3D. Toutes les coordonnées sont dans
 * le repère local `frame` (mètres, origine au centre de la zone).
 *
 * Une source en échec vaut `null` ; son erreur est dans `errors`. Les autres restent
 * utilisables.
 */
export interface ZoneData {
  /** Zone chargée (emprise arrondie au millionième de degré, voir `normalizeZone`). */
  readonly zone: GeoBBox;
  /** Repère local commun aux trois sources. */
  readonly frame: LocalFrame;
  /** Bâtiments BD TOPO (IGN), ou `null` en cas d'échec. */
  readonly buildings: BuildingsResult | null;
  /** Routes, eau et végétation (OpenStreetMap), ou `null` en cas d'échec. */
  readonly osm: OsmData | null;
  /** Relief RGE ALTI (IGN), ou `null` en cas d'échec. */
  readonly terrain: Heightmap | null;
  /** Fin du chargement. */
  readonly loadedAt: Date;
  /** Provenance de chaque source chargée. */
  readonly sources: Readonly<Partial<Record<ZoneSource, SourceInfo>>>;
  /** Erreur de chaque source en échec. */
  readonly errors: Readonly<Partial<Record<ZoneSource, ZoneSourceError>>>;
  /** Attributions des données présentes, à afficher avec elles. */
  readonly attributions: readonly DataAttribution[];
}
