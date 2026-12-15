"""Send the confirmation email once, after the booking is saved. Part of the made-up Project Atlas demo."""


def confirm(outbox, booking: dict) -> None:
    if booking.get("confirmation_sent"):
        return
    outbox.send(template="booking-confirmed", booking_id=booking["id"])
    booking["confirmation_sent"] = True
