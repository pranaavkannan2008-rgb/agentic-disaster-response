"""
Module 9: Orchestrated Multi-Agent Disaster Reasoning System (agents.py)

Coordinates 5 specialized agents over a shared `MissionState` with explicit
JSON schemas:
  1. Image Interpretation Agent   (UAV + satellite detections per zone)
  2. Damage Analysis Agent        (buildings, roads, critical infrastructure)
  3. Spatial Reasoning Agent      (location, nearby facilities, access & routes)
  4. Prioritisation Agent         (transparent weighted formula & rank)
  5. Emergency Response Agent     (resource deployment + evidence-backed explainer)

Supports Google Gemini (`gemini-2.5-flash`) with structured JSON output when
`GEMINI_API_KEY` is configured and `agent.use_llm` is true, and automatically
falls back to a deterministic offline rule-based engine when offline or without
an API key.
"""

from __future__ import annotations

import argparse
import json
import logging
import os
from pathlib import Path
import time
from typing import Any

from pydantic import BaseModel, Field

from src.data_ingest import load_config, setup_logging

logger = logging.getLogger("disaster_ai.agents")


# ---------------------------------------------------------------------------
# Strict JSON Schemas (Shared by Gemini Structured Output & Rule Fallback)
# ---------------------------------------------------------------------------


class ZoneInterpretation(BaseModel):
    zone_id: str
    people_detected: int
    vehicles_detected: int
    uav_buildings_detected: int
    sat_buildings_total: int
    summary: str


class ImageInterpretationOutput(BaseModel):
    agent_name: str = "ImageInterpretationAgent"
    total_people_uav: int
    total_vehicles_uav: int
    zone_interpretations: list[ZoneInterpretation]


class ZoneDamageSummary(BaseModel):
    zone_id: str
    buildings_flooded: int
    buildings_damaged: int
    buildings_major_destroyed: int
    mean_damage_severity: float
    blocked_roads_in_zone: int
    damage_narrative: str


class DamageAnalysisOutput(BaseModel):
    agent_name: str = "DamageAnalysisAgent"
    hazard_type: str
    flooded_area_ha: float
    total_blocked_roads: int
    non_operational_facilities: int
    zone_damages: list[ZoneDamageSummary]


class ZoneSpatialContext(BaseModel):
    zone_id: str
    access_cut: bool
    nearest_shelter_name: str
    nearest_shelter_km: float | None
    nearest_shelter_accessible: bool
    nearest_hospital_name: str
    nearest_hospital_km: float | None
    nearest_hospital_accessible: bool
    spatial_narrative: str


class SpatialReasoningOutput(BaseModel):
    agent_name: str = "SpatialReasoningAgent"
    zone_spatial_contexts: list[ZoneSpatialContext]


class ZonePriorityScore(BaseModel):
    zone_id: str
    priority_rank: int
    priority_score: float
    score_breakdown: dict[str, float]
    formula_text: str


class PrioritisationOutput(BaseModel):
    agent_name: str = "PrioritisationAgent"
    weights: dict[str, float]
    ranked_zones: list[ZonePriorityScore]


class ExplainableRecommendation(BaseModel):
    zone_id: str
    priority_rank: int
    priority_score: float
    recommended_actions: list[str]
    assigned_units: list[str]
    unmet_demand: bool
    evidence_explanation: str


class EmergencyResponseOutput(BaseModel):
    agent_name: str = "EmergencyResponsePlanningAgent"
    executive_summary: str
    llm_mode: str
    recommendations: list[ExplainableRecommendation]


# ---------------------------------------------------------------------------
# Deterministic Agent Functions (Always Runnable Offline)
# ---------------------------------------------------------------------------


def run_image_interpretation_agent(geo_ctx: dict[str, Any], uav_raw: dict[str, Any]) -> ImageInterpretationOutput:
    zones = geo_ctx.get("zones", [])
    z_interps = [
        ZoneInterpretation(
            zone_id=z["zone_id"],
            people_detected=int(z["people_detected"]),
            vehicles_detected=int(z["vehicles_detected"]),
            uav_buildings_detected=int(z["uav_buildings_detected"]),
            sat_buildings_total=int(z["buildings_total"]),
            summary=(
                f"{z['zone_id']}: UAV tracked {z['people_detected']} people and "
                f"{z['vehicles_detected']} vehicles near {z['buildings_total']} mapped structures."
            ),
        )
        for z in zones
    ]
    return ImageInterpretationOutput(
        total_people_uav=sum(z.people_detected for z in z_interps),
        total_vehicles_uav=sum(z.vehicles_detected for z in z_interps),
        zone_interpretations=z_interps,
    )


def run_damage_analysis_agent(
    geo_ctx: dict[str, Any],
    hazard_summary: dict[str, Any],
) -> DamageAnalysisOutput:
    z_damages = [
        ZoneDamageSummary(
            zone_id=z["zone_id"],
            buildings_flooded=int(z["buildings_flooded"]),
            buildings_damaged=int(z["buildings_damaged"]),
            buildings_major_destroyed=int(z["buildings_major_destroyed"]),
            mean_damage_severity=float(z["mean_damage_severity"]),
            blocked_roads_in_zone=int(z["blocked_roads_in_zone"]),
            damage_narrative=(
                f"{z['buildings_flooded']} flooded, {z['buildings_major_destroyed']} major/destroyed buildings; "
                f"{z['blocked_roads_in_zone']}/{z['total_roads_in_zone']} road segments blocked."
            ),
        )
        for z in geo_ctx.get("zones", [])
    ]
    return DamageAnalysisOutput(
        hazard_type=str(hazard_summary.get("hazard_type", "flood")),
        flooded_area_ha=float(hazard_summary.get("flooded_area_ha", 0.0)),
        total_blocked_roads=int(hazard_summary.get("roads", {}).get("blocked_segments", 0)),
        non_operational_facilities=int(hazard_summary.get("facilities", {}).get("non_operational", 0)),
        zone_damages=z_damages,
    )


def run_spatial_reasoning_agent(geo_ctx: dict[str, Any]) -> SpatialReasoningOutput:
    items = []
    for z in geo_ctx.get("zones", []):
        sh = z["nearest_shelter"]
        hp = z["nearest_hospital"]
        via = ", ".join(sh.get("via_roads") or []) or "direct corridor"
        sh_status = "accessible" if sh.get("accessible") else "road access severed"
        items.append(
            ZoneSpatialContext(
                zone_id=z["zone_id"],
                access_cut=bool(z["access_cut"]),
                nearest_shelter_name=str(sh.get("name", "Unknown")),
                nearest_shelter_km=sh.get("distance_km"),
                nearest_shelter_accessible=bool(sh.get("accessible")),
                nearest_hospital_name=str(hp.get("name", "Unknown")),
                nearest_hospital_km=hp.get("distance_km"),
                nearest_hospital_accessible=bool(hp.get("accessible")),
                spatial_narrative=(
                    f"Nearest shelter '{sh.get('name')}' at {sh.get('distance_km')} km ({sh_status} via {via}); "
                    f"nearest hospital '{hp.get('name')}' at {hp.get('distance_km')} km."
                ),
            )
        )
    return SpatialReasoningOutput(zone_spatial_contexts=items)


def run_prioritisation_agent(
    geo_ctx: dict[str, Any],
    weights: dict[str, float],
) -> PrioritisationOutput:
    """Compute transparent weighted priority scores across all affected zones."""
    zones = geo_ctx.get("zones", [])
    if not zones:
        return PrioritisationOutput(weights=weights, ranked_zones=[])

    max_people = max([float(z["people_detected"]) for z in zones] + [1.0])
    max_pop = max([float(z["population_exposure"]) for z in zones] + [1.0])
    max_dist = max([float(z["nearest_hospital"].get("distance_km") or 1.0) for z in zones] + [1.0])

    w_p = float(weights.get("people_count", 0.30))
    w_d = float(weights.get("damage_severity", 0.25))
    w_pop = float(weights.get("population_exposure", 0.20))
    w_cut = float(weights.get("access_cut", 0.15))
    w_dist = float(weights.get("facility_distance", 0.10))

    formula_str = (
        f"Score = {w_p:.2f}*norm(people) + {w_d:.2f}*damage_severity + "
        f"{w_pop:.2f}*norm(pop_exposure) + {w_cut:.2f}*access_cut + {w_dist:.2f}*norm(hospital_dist)"
    )

    scored: list[dict[str, Any]] = []
    for z in zones:
        t_people = float(z["people_detected"]) / max_people
        t_dmg = min(1.0, float(z["mean_damage_severity"]) + 0.1 * float(z["buildings_flooded"]))
        t_pop = float(z["population_exposure"]) / max_pop
        t_cut = 1.0 if z["access_cut"] else (0.5 if int(z["blocked_roads_in_zone"]) > 0 else 0.0)
        t_dist = float(z["nearest_hospital"].get("distance_km") or 0.0) / max_dist

        total = w_p * t_people + w_d * t_dmg + w_pop * t_pop + w_cut * t_cut + w_dist * t_dist
        scored.append(
            {
                "zone_id": z["zone_id"],
                "score": round(total, 4),
                "breakdown": {
                    "people_term": round(w_p * t_people, 4),
                    "damage_term": round(w_d * t_dmg, 4),
                    "population_term": round(w_pop * t_pop, 4),
                    "access_cut_term": round(w_cut * t_cut, 4),
                    "facility_dist_term": round(w_dist * t_dist, 4),
                },
            }
        )

    scored.sort(key=lambda x: x["score"], reverse=True)
    ranked = [
        ZonePriorityScore(
            zone_id=item["zone_id"],
            priority_rank=rank,
            priority_score=item["score"],
            score_breakdown=item["breakdown"],
            formula_text=formula_str,
        )
        for rank, item in enumerate(scored, start=1)
    ]
    return PrioritisationOutput(weights={k: float(v) for k, v in weights.items()}, ranked_zones=ranked)


def _deterministic_explainer(
    geo_ctx: dict[str, Any],
    priority_out: PrioritisationOutput,
    deployment_plan: dict[str, Any],
) -> EmergencyResponseOutput:
    """Build deterministic evidence-grounded recommendations when Gemini is offline/absent."""
    zone_map = {z["zone_id"]: z for z in geo_ctx.get("zones", [])}
    demand_map = {d["zone_id"]: d for d in deployment_plan.get("zone_demand_summary", [])}
    assign_by_zone: dict[str, list[dict[str, Any]]] = {}
    for a in deployment_plan.get("assignments", []):
        assign_by_zone.setdefault(a["target_zone"], []).append(a)

    recs: list[ExplainableRecommendation] = []
    for rz in priority_out.ranked_zones:
        zid = rz.zone_id
        z = zone_map[zid]
        dem = demand_map.get(zid, {})
        units = assign_by_zone.get(zid, [])
        sh = z["nearest_shelter"]

        via = ", ".join(sh.get("via_roads") or []) or "nearest corridor"
        access_phrase = (
            "access road cut"
            if z["access_cut"]
            else f"{z['blocked_roads_in_zone']}/{z['total_roads_in_zone']} roads blocked"
        )
        unit_phrases = [
            f"{u['unit_type']} {u['unit_id']} (ETA {u['eta_min']} min via {u['route_mode']})"
            for u in units
        ]
        unit_summary = "; ".join(unit_phrases) if unit_phrases else "No unit currently assigned (escalate mutual aid)"

        evidence = (
            f"{zid} is priority {rz.priority_rank} (score {rz.priority_score:.2f}): "
            f"{z['people_detected']} people detected, {z['buildings_flooded']} buildings flooded "
            f"({z['buildings_major_destroyed']} major/destroyed), est. {int(round(z['population_exposure']))} residents exposed, "
            f"{access_phrase}, nearest shelter {sh.get('name')} at {sh.get('distance_km')} km via {via}; "
            f"dispatched {unit_summary}."
        )
        actions = [
            f"Deploy {u['unit_id']} ({u['unit_name']}) from {u['base_name']} -> {zid} (ETA {u['eta_min']} min)."
            for u in units
        ]
        if dem.get("unmet_demand"):
            actions.append(
                f"UNMET DEMAND ALERT: {dem.get('unmet_people', 0)} additional people exceed local capacity — request backup."
            )
        if not actions:
            actions.append("Dispatch reconnaissance & amphibious relief unit immediately.")

        recs.append(
            ExplainableRecommendation(
                zone_id=zid,
                priority_rank=rz.priority_rank,
                priority_score=rz.priority_score,
                recommended_actions=actions,
                assigned_units=[u["unit_id"] for u in units],
                unmet_demand=bool(dem.get("unmet_demand", False)),
                evidence_explanation=evidence,
            )
        )

    top_zone = recs[0].zone_id if recs else "None"
    exec_sum = (
        f"Assessed {len(recs)} affected zones under {geo_ctx.get('hazard_type', 'flood').upper()} protocol. "
        f"Top priority: {top_zone}. Dispatched {len(deployment_plan.get('assignments', []))} response units."
    )
    return EmergencyResponseOutput(
        executive_summary=exec_sum,
        llm_mode="deterministic_rule_fallback",
        recommendations=recs,
    )


def _gemini_explainer(
    img_out: ImageInterpretationOutput,
    dmg_out: DamageAnalysisOutput,
    spa_out: SpatialReasoningOutput,
    pri_out: PrioritisationOutput,
    deployment_plan: dict[str, Any],
    model_name: str,
    temperature: float,
) -> EmergencyResponseOutput | None:
    """Invoke Gemini 2.5 Flash with strict JSON schema output using shared agent state."""
    api_key = os.environ.get("GEMINI_API_KEY", "").strip()
    if not api_key or api_key == "MY_GEMINI_API_KEY":
        return None

    try:
        from google import genai
        from google.genai import types

        client = genai.Client(api_key=api_key)
        prompt_payload = {
            "image_interpretation": img_out.model_dump(),
            "damage_analysis": dmg_out.model_dump(),
            "spatial_reasoning": spa_out.model_dump(),
            "prioritisation": pri_out.model_dump(),
            "deployment_plan": deployment_plan,
        }
        instruction = (
            "You are the Emergency Response Planning & Explainer Agent for an ISRO-aligned Disaster Management System. "
            "Given the structured outputs of the 4 upstream agents and the optimized deployment plan, produce an "
            "EmergencyResponseOutput JSON object. Preserve exact zone_id, priority_rank, priority_score, assigned_units, "
            "and unmet_demand values. Write concise, quantitative evidence_explanation strings citing people detected, "
            "buildings flooded/damaged, road access status, nearest shelter distance, and assigned unit ETA."
        )
        response = client.models.generate_content(
            model=model_name,
            contents=f"{instruction}\n\nMISSION_STATE_JSON:\n{json.dumps(prompt_payload)}",
            config=types.GenerateContentConfig(
                temperature=temperature,
                response_mime_type="application/json",
                response_schema=EmergencyResponseOutput,
            ),
        )
        parsed = EmergencyResponseOutput.model_validate_json(response.text)
        parsed.llm_mode = f"gemini:{model_name}"
        return parsed
    except Exception as exc:
        logger.warning("Gemini API call unavailable/failed (%s); using deterministic fallback.", exc)
        return None


def run_agents(config_path: str | Path) -> dict[str, Any]:
    """Orchestrate the 5-agent disaster reasoning workflow and write recommendations.json."""
    setup_logging()
    cfg_file = Path(config_path).resolve()
    base_dir = cfg_file.parent
    cfg = load_config(cfg_file)

    out_dir = (base_dir / cfg["paths"].get("outputs_dir", "outputs")).resolve()
    geo_ctx = json.loads((out_dir / "geo_context.json").read_text(encoding="utf-8"))
    hazard_summary = json.loads((out_dir / "hazard_assessment_summary.json").read_text(encoding="utf-8"))
    deployment_plan = json.loads((out_dir / "deployment_plan.json").read_text(encoding="utf-8"))
    uav_raw_path = out_dir / "uav_detections_raw.json"
    uav_raw = json.loads(uav_raw_path.read_text(encoding="utf-8")) if uav_raw_path.exists() else {}

    t0 = time.perf_counter()
    img_out = run_image_interpretation_agent(geo_ctx, uav_raw)
    t_cv_ms = round((time.perf_counter() - t0) * 1000, 1)

    t1 = time.perf_counter()
    dmg_out = run_damage_analysis_agent(geo_ctx, hazard_summary)
    t_dmg_ms = round((time.perf_counter() - t1) * 1000, 1)

    t2 = time.perf_counter()
    spa_out = run_spatial_reasoning_agent(geo_ctx)
    t_spa_ms = round((time.perf_counter() - t2) * 1000, 1)

    t3 = time.perf_counter()
    pri_out = run_prioritisation_agent(geo_ctx, cfg["priority_weights"])
    t_pri_ms = round((time.perf_counter() - t3) * 1000, 1)

    t4 = time.perf_counter()
    agent_cfg = cfg.get("agent", {})
    resp_out: EmergencyResponseOutput | None = None
    if bool(agent_cfg.get("use_llm", True)):
        resp_out = _gemini_explainer(
            img_out=img_out,
            dmg_out=dmg_out,
            spa_out=spa_out,
            pri_out=pri_out,
            deployment_plan=deployment_plan,
            model_name=str(agent_cfg.get("gemini_model", "gemini-2.5-flash")),
            temperature=float(agent_cfg.get("temperature", 0.1)),
        )

    if resp_out is None:
        resp_out = _deterministic_explainer(geo_ctx, pri_out, deployment_plan)
    t_resp_ms = round((time.perf_counter() - t4) * 1000, 1)

    trace = {
        "simulated": False,
        "hazard_type": cfg["project"]["hazard_type"],
        "pipeline_summary": {
            "status": "Completed",
            "completed_steps": 7,
            "total_steps": 7,
            "total_duration_ms": round(t_cv_ms + t_dmg_ms + t_spa_ms + t_pri_ms + t_resp_ms, 1),
        },
        "agent_execution": [
            {
                "key": "data_collection",
                "name": "Data Collection",
                "description": "Normalized UAV telemetry, satellite rasters, OSM roads/facilities, and population grid.",
                "status": "Completed",
                "duration_ms": 0.0,
            },
            {
                "key": "computer_vision",
                "name": "Computer Vision",
                "description": "Aggregated UAV object tracks and satellite building interpretations per zone.",
                "status": "Completed",
                "duration_ms": t_cv_ms,
            },
            {
                "key": "damage_assessment",
                "name": "Damage Assessment",
                "description": "Evaluated building severity, flooded extent, and road/facility impacts.",
                "status": "Completed",
                "duration_ms": t_dmg_ms,
            },
            {
                "key": "spatial_reasoning",
                "name": "Spatial Reasoning",
                "description": "Computed accessible road routes and distances to operational shelters and hospitals.",
                "status": "Completed",
                "duration_ms": t_spa_ms,
            },
            {
                "key": "prioritisation",
                "name": "Prioritisation",
                "description": "Ranked zones using transparent weighted emergency urgency formula.",
                "status": "Completed",
                "duration_ms": t_pri_ms,
            },
            {
                "key": "response_planning",
                "name": "Response Planning",
                "description": "Synthesized deployment actions and evidence-backed recommendations.",
                "status": "Completed",
                "duration_ms": t_resp_ms,
            },
        ],
        "shared_mission_state": {
            "hazard_type": cfg["project"]["hazard_type"],
            "image_interpretation_agent": img_out.model_dump(),
            "damage_analysis_agent": dmg_out.model_dump(),
            "spatial_reasoning_agent": spa_out.model_dump(),
            "prioritisation_agent": pri_out.model_dump(),
            "emergency_response_agent": resp_out.model_dump(),
        },
    }
    (out_dir / "agent_trace.json").write_text(json.dumps(trace, indent=2), encoding="utf-8")

    rec_payload = {
        "hazard_type": cfg["project"]["hazard_type"],
        "llm_mode": resp_out.llm_mode,
        "executive_summary": resp_out.executive_summary,
        "priority_formula": pri_out.ranked_zones[0].formula_text if pri_out.ranked_zones else "",
        "priority_weights": pri_out.weights,
        "ranked_zones": [r.model_dump() for r in pri_out.ranked_zones],
        "recommendations": [r.model_dump() for r in resp_out.recommendations],
    }
    (out_dir / "recommendations.json").write_text(json.dumps(rec_payload, indent=2), encoding="utf-8")
    logger.info("Multi-agent reasoning complete (%s): %s", resp_out.llm_mode, resp_out.executive_summary)
    return rec_payload


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description="Run 5-agent disaster reasoning orchestrator.")
    parser.add_argument("--config", type=str, default="config.yaml")
    args = parser.parse_args()
    run_agents(args.config)
