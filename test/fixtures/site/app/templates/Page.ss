<main>$Layout</main>
<% loop $Related %>
  <% with $Author %>
    <% include PersonBox Heading=$Up.Title %>
  <% end_with %>
<% end_loop %>
