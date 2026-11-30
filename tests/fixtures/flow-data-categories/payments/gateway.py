import stripe


def charge(order, amount):
    """Charge the customer for an order."""
    return stripe.PaymentIntent.create(
        amount=amount,
        currency=order.currency,
        receipt_email=order.email,
        shipping={"address": order.shipping_address, "phone": order.phone},
    )
