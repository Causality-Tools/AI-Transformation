"""The repair status endpoint. Part of the made-up Project Atlas demo."""

STEPS = ["booked", "received", "in_repair", "ready"]


def status(repair: dict) -> dict:
    step = repair["step"]
    return {"step": step, "position": STEPS.index(step) + 1, "of": len(STEPS)}
