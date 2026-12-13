require "net/http"

class Charge
  def call(payload)
    Net::HTTP.post(URI("https://api.stripe.com/v1/charges"), payload.to_json)
  end
end
