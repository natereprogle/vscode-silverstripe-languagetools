<div id="widget-host">
<% with Widget %>

	<div>
		$WidgetForm
	</div>

<% end_with %>
</div>


 <style>
	<% if $ShowAdvancedFields %>
		.advanced {
			color: red;
		}
	<% end_if %>
	.basic {
		color: blue;
	}
</style>


 <script>

	<%-- Cache jQuery selectors at script init so we don't re-walk the DOM. --%>
	var form = $('#widget-form', $('#widget-host')),
		mode_select = $('select[name=Mode]', form),
		mode_other = $('input[name=Mode_Other]', form),
		mode_other_holder = mode_other.closest('div.field'),

		colour_select = $('select[name=Colour]', form),
		colour_other = $('input[name=Colour_Other]', form),
		colour_other_holder = colour_other.closest('div.field'),

		size_select = $('select[name=Size]', form),
		size_holder = size_select.closest('div.field'),

		notes_field = $('textarea[name=Notes]', form),
		notes_field_holder = notes_field.closest('div.field');

		<% if $ShowAdvancedFields %>
		// Only available when advanced fields are enabled.
		var advanced_other = $('input[name="Advanced_Other_Option[Other]"]', form),
			advanced_field = $('select[name=Advanced_Other]'),
			advanced_holder = advanced_field.closest('div.field');
		<% end_if %>


		mode_select.off('change');
		mode_select.on('change', function(){

			var self = $(this),
				value = self.val();

			console.log('mode changed:', value);

			if(value == 'Other'){
				mode_other_holder.removeClass('visibility-hidden');
			}else{
				mode_other_holder.addClass('visibility-hidden');
			}
		});

		mode_select.trigger('change');


		<% if $ShowAdvancedFields %>
			// Keep the advanced field in sync with its toggle.
			if(advanced_other.is(':checked')){
				advanced_holder.show();
			}else{
				advanced_holder.hide();
			}
		<% end_if %>


		colour_select.off('change');
		colour_select.on('change', function(){
			var self = $(this),
				value = self.val();

			if(value === 'Other'){
				colour_other_holder.removeClass('visibility-hidden');
			}else{
				colour_other_holder.addClass('visibility-hidden');
			}
		});

</script>
