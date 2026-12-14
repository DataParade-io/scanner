class UserMailer < ApplicationMailer
  def welcome(user)
    mail(to: user.email)
  end
end
