class Customer < ApplicationRecord
  has_secure_password

  def digest(secret)
    BCrypt::Password.create(secret)
  end
end
