class Staff < ApplicationRecord
  has_secure_password

  def valid?(secret)
    BCrypt::Password.new(password_digest) == secret
  end
end
