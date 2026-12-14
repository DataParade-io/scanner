class IssuesController < ApplicationController
  def index
    @issues = Issue.where(project_id: params[:project_id])
  end
end
