"""Create, confirm and cancel bookings. Part of the made-up Project Atlas demo."""

from datetime import datetime, timezone


def create_booking(store, workshop_id: str, starts_at: datetime) -> dict:
    booking = {"workshop_id": workshop_id, "starts_at": starts_at.astimezone(timezone.utc), "status": "booked"}
    return store.save(booking)


def cancel_booking(store, booking_id: str) -> dict:
    booking = store.get(booking_id)
    if booking["status"] != "booked":
        raise ValueError("Only a booking whose repair has not been received can be cancelled.")
    booking["status"] = "cancelled"
    return store.save(booking)
