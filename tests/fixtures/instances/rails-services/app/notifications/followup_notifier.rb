# Notifies a volunteer that a followup was created.

module Shop
end

class FollowupNotifier < BaseNotifier
  deliver_by :database
end
